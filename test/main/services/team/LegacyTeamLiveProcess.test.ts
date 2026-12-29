// @vitest-environment node
import { spawn } from 'node:child_process';
import { once } from 'node:events';

import { describe, expect, it } from 'vitest';

import {
  defaultLegacyTeamProcessProbe,
  findLiveLegacyTeamProcess,
  type LegacyTeamProcessProbe,
  type LegacyTeamProcessRow,
  parseLegacyTeamProcessRows,
} from '../../../../src/main/services/team/provisioning/LegacyTeamLiveProcess';

const TEAM = 'test-old-team';
const SELF = 900_001;
const APP = '/Applications/Агент Teams.app/Contents/MacOS/Agent Teams';

function probe(
  rows: LegacyTeamProcessRow[] | (() => never),
  overrides: Partial<LegacyTeamProcessProbe> = {}
): LegacyTeamProcessProbe {
  return {
    platform: 'darwin',
    selfPid: SELF,
    appExecutable: APP,
    readProcessTable: async () => (typeof rows === 'function' ? rows() : rows),
    ...overrides,
  };
}
const base: LegacyTeamProcessRow[] = [
  { pid: 1, parentPid: 0, command: '/sbin/launchd' },
  { pid: SELF, parentPid: 1, command: APP },
  // Helpers several levels below this app are its own, not another instance.
  { pid: 900_002, parentPid: SELF, command: `${APP} --type=gpu-process` },
  { pid: 900_003, parentPid: 900_002, command: `${APP} --type=renderer` },
  { pid: 900_004, parentPid: 900_003, command: `${APP} --type=utility` },
  // Unrelated processes that merely mention the name are not this Team.
  { pid: 500, parentPid: 1, command: `vim /work/${TEAM}/notes.md` },
  { pid: 501, parentPid: 1, command: `claude --team-name ${TEAM}-2 --agent-id a` },
];

describe('legacy Team liveness', () => {
  it('treats a Team without a live process as an ordinary stopped Team', async () => {
    await expect(findLiveLegacyTeamProcess(TEAM, probe(base))).resolves.toBeNull();
  });

  it('holds while a process of the Team runs, including a child of this app', async () => {
    for (const parentPid of [1, SELF])
      await expect(
        findLiveLegacyTeamProcess(
          TEAM,
          probe([
            ...base,
            { pid: 600, parentPid, command: `claude --team-name ${TEAM} --agent-id x` },
          ])
        )
      ).resolves.toBe('team-process');
  });

  it('never attributes its own process to the Team', async () => {
    const rows = base.map((row) =>
      row.pid === SELF ? { ...row, command: `${APP} --team-name ${TEAM}` } : row
    );
    await expect(findLiveLegacyTeamProcess(TEAM, probe(rows))).resolves.toBeNull();
  });

  it('holds while another instance of this app may own the lead', async () => {
    await expect(
      findLiveLegacyTeamProcess(TEAM, probe([...base, { pid: 700, parentPid: 1, command: APP }]))
    ).resolves.toBe('app-instance');
    await expect(
      findLiveLegacyTeamProcess(
        TEAM,
        probe([...base, { pid: 701, parentPid: 1, command: `"C:\\APP\\AGENT TEAMS.EXE" --x` }], {
          platform: 'win32',
          appExecutable: 'C:\\App\\Agent Teams.exe',
        })
      )
    ).resolves.toBe('app-instance');
    // Outside the app (tests, scripts) only Team processes count.
    await expect(
      findLiveLegacyTeamProcess(
        TEAM,
        probe([...base, { pid: 702, parentPid: 1, command: APP }], { appExecutable: null })
      )
    ).resolves.toBeNull();
  });

  it('holds when the process table cannot be read', async () => {
    await expect(
      findLiveLegacyTeamProcess(
        TEAM,
        probe(() => {
          throw new Error('TEST unreadable');
        })
      )
    ).resolves.toBe('process-table');
    await expect(findLiveLegacyTeamProcess(TEAM, probe([]))).resolves.toBe('process-table');
    expect(() => parseLegacyTeamProcessRows('garbage\n')).toThrow();
  });

  it('parses ps rows with and without a command', () => {
    expect(parseLegacyTeamProcessRows('  12   1 /bin/zsh -l\n13 12\n')).toEqual([
      { pid: 12, parentPid: 1, command: '/bin/zsh -l' },
      { pid: 13, parentPid: 12, command: '' },
    ]);
  });

  it.runIf(process.platform !== 'win32')(
    'reads non-ASCII command lines intact from the real process table',
    async () => {
      const marker = '/tmp/Агент Teams/TEST-非ASCII';
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', marker], {
        stdio: 'ignore',
        env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
      });
      try {
        await once(child, 'spawn');
        const rows = await defaultLegacyTeamProcessProbe().readProcessTable();
        expect(rows.find((row) => row.pid === child.pid)?.command).toContain(marker);
      } finally {
        child.kill('SIGKILL');
        await once(child, 'exit');
      }
    }
  );
});
