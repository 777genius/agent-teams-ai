/** Only live members other than the supervisor and its ps probe keep the group open. */
export function hasOtherLiveGroupMembers(
  listing: string,
  group: number,
  excluded: ReadonlySet<number>
): boolean {
  return listing.split('\n').some((line) => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)/);
    if (!match) return false;
    const pid = Number(match[1]);
    return Number(match[2]) === group && !excluded.has(pid) && !match[3].startsWith('Z');
  });
}
