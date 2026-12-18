// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  findLiveLegacyTeamProcess,
  type LegacyTeamProcessProbe,
  type LegacyTeamProcessRow,
  parseLegacyTeamProcessRows,
} from '../../../../src/main/services/team/provisioning/LegacyTeamLiveProcess';

const TEAM = 'test-old-team';
const SELF = 900_001;
const APP = '/Applications/Agent Teams.app/Contents/MacOS/Agent Teams';

function probe(
  rows: LegacyTeamProcessRow[] | (() => never),
  overrides: Partial<LegacyTeamProcessProbe> = {}
): LegacyTeamProcessProbe {
  return {
    platform: 'darwin',
    selfPid: SELF,
    appExecutable: APP,
    readProcessTable: typeof rows === 'function' ? rows : () => rows,
    ...overrides,
  };
}
const base: LegacyTeamProcessRow[] = [
  { pid: 1, parentPid: 0, command: '/sbin/launchd' },
  { pid: SELF, parentPid: 1, command: APP },
  { pid: 900_002, parentPid: SELF, command: `${APP} --type=renderer` },
  // Unrelated processes that merely mention the name are not this Team.
  { pid: 500, parentPid: 1, command: `vim /work/${TEAM}/notes.md` },
  { pid: 501, parentPid: 1, command: `claude --team-name ${TEAM}-2 --agent-id a` },
];

describe('legacy Team liveness', () => {
  it('treats a Team without a live process as an ordinary stopped Team', () => {
    expect(findLiveLegacyTeamProcess(TEAM, probe(base))).toBeNull();
  });

  it('holds while a process of the Team runs, including a child of this app', () => {
    for (const parentPid of [1, SELF])
      expect(
        findLiveLegacyTeamProcess(
          TEAM,
          probe([
            ...base,
            { pid: 600, parentPid, command: `claude --team-name ${TEAM} --agent-id x` },
          ])
        )
      ).toBe('team-process');
  });

  it('holds while another instance of this app may own the lead', () => {
    expect(
      findLiveLegacyTeamProcess(TEAM, probe([...base, { pid: 700, parentPid: 1, command: APP }]))
    ).toBe('app-instance');
    expect(
      findLiveLegacyTeamProcess(
        TEAM,
        probe([...base, { pid: 701, parentPid: 1, command: `"C:\\APP\\AGENT TEAMS.EXE" --x` }], {
          platform: 'win32',
          appExecutable: 'C:\\App\\Agent Teams.exe',
        })
      )
    ).toBe('app-instance');
  });

  it('holds when the process table cannot be read', () => {
    expect(
      findLiveLegacyTeamProcess(
        TEAM,
        probe(() => {
          throw new Error('TEST unreadable');
        })
      )
    ).toBe('process-table');
    expect(findLiveLegacyTeamProcess(TEAM, probe([]))).toBe('process-table');
    expect(() => parseLegacyTeamProcessRows('garbage\n')).toThrow();
  });

  it('parses ps rows with and without a command', () => {
    expect(parseLegacyTeamProcessRows('  12   1 /bin/zsh -l\n13 12\n')).toEqual([
      { pid: 12, parentPid: 1, command: '/bin/zsh -l' },
      { pid: 13, parentPid: 12, command: '' },
    ]);
  });
});
