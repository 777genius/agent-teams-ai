import assert from 'node:assert/strict';

interface PsChild { pid: number; parentPid: number; groupId: number; birth: string; command: string }
interface KernelChild { pid: number; ppid: number; group: number; birth: string }

/** Reject a changing or incomplete direct-child census before classifying any native process. */
export function assertStableDesktopSourceChildren(
  hostPid: number, firstPs: readonly PsChild[], secondPs: readonly PsChild[],
  firstKernel: readonly KernelChild[], secondKernel: readonly KernelChild[]
): void {
  const ps = (rows: readonly PsChild[]) => rows.filter(row => row.parentPid === hostPid)
    .map(row => ({ ...row })).sort((a, b) => a.pid - b.pid);
  const kernel = (rows: readonly KernelChild[]) => rows.filter(row => row.ppid === hostPid)
    .map(({ pid, ppid, group, birth }) => ({ pid, ppid, group, birth })).sort((a, b) => a.pid - b.pid);
  const before = ps(firstPs), after = ps(secondPs), first = kernel(firstKernel), last = kernel(secondKernel);
  assert.deepEqual(after, before, 'complete direct Host children stable across ps snapshots');
  assert.deepEqual(last, first, 'complete direct Host children stable across kernel snapshots');
  assert.deepEqual(first.map(row => [row.pid, row.ppid, row.group]),
    before.map(row => [row.pid, row.parentPid, row.groupId]), 'kernel and ps direct children agree');
}

/** Every direct child with the selected executable must appear in the owned native census. */
export function assertDesktopSourceChildClassified(
  identity: KernelChild, executable: string, selectedExecutable: string, direct: readonly KernelChild[]
): void {
  const present = direct.some(row => row.pid === identity.pid && row.ppid === identity.ppid &&
    row.group === identity.group && row.birth === identity.birth);
  assert.equal(executable === selectedExecutable, present,
    'selected executable child must match native census with the same kernel identity');
}
