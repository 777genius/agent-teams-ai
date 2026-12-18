// @vitest-environment node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  ensureLegacyColdCustodyRelease,
  evaluateLegacyColdCustody,
  hasLegacyColdCustodyFence,
  LEGACY_COLD_CUSTODY_RELEASE_FILE,
  type LegacyColdCustodyHoldReason,
  type LegacyColdCustodyProcess,
  type LegacyColdCustodyProbe,
} from '../../../../src/main/services/team/provisioning/LegacyColdCustodyRelease';

const TEAM = 'desktop-e2e-20261024-cancel-fixed-ordinary';
const STOPPED_AT = '2026-10-23T23:24:07.351Z';
const STOPPED_MS = Date.parse(STOPPED_AT);
const LEAD_PID = 30898;
const MEMBER_PID = 31059;
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** The actual shape an October main Stop left behind: markers, bootstrap pair and runtime log. */
function stoppedTeam() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-cold-custody-')));
  roots.push(root);
  const team = join(root, TEAM);
  mkdirSync(join(team, 'runtime'), { recursive: true });
  const stopId = '9de6f121-347a-4892-8fc4-1a48f4134436';
  const write = (name: string, value: string) => writeFileSync(join(team, name), value);
  write('config.json', JSON.stringify({ name: TEAM, members: [{ name: 'team-lead' }] }));
  write(
    'launch-stopped.json',
    JSON.stringify({ version: 1, teamName: TEAM, stopId, stoppedAt: STOPPED_AT })
  );
  write(
    'launch-freshness.json',
    JSON.stringify({ version: 1, teamName: TEAM, kind: 'stop', stopId })
  );
  write(
    'bootstrap-state.json',
    JSON.stringify({ version: 1, runId: 'TEST-run', ownerPid: LEAD_PID, phase: 'completed' })
  );
  write(
    'runtime/alice.runtime.jsonl',
    `${JSON.stringify({ type: 'process_spawned', pid: MEMBER_PID })}\n${JSON.stringify({ type: 'exited', pid: MEMBER_PID })}\n`
  );
  return { team, write, record: join(team, LEGACY_COLD_CUSTODY_RELEASE_FILE) };
}

const unrelated: LegacyColdCustodyProcess = {
  pid: 1,
  startedAtMs: STOPPED_MS - 86_400_000,
  command: '/sbin/launchd',
  cwd: '/',
};
function probe(
  rows: LegacyColdCustodyProcess[] | (() => LegacyColdCustodyProcess[]),
  platform: NodeJS.Platform = 'darwin'
): LegacyColdCustodyProbe {
  return {
    platform,
    selfPid: 999_999,
    readProcessTable: typeof rows === 'function' ? rows : () => rows,
  };
}
function ensure(team: string, value: LegacyColdCustodyProbe) {
  const holds: LegacyColdCustodyHoldReason[] = [];
  const release = ensureLegacyColdCustodyRelease(team, TEAM, {
    probe: value,
    onHold: (reason) => holds.push(reason),
  });
  return { release, holds };
}

describe('cold custody release for teams stopped by an earlier app version', () => {
  it('releases when every recorded pid is dead, idempotently, and fences legacy Launch', () => {
    const f = stoppedTeam();
    expect(hasLegacyColdCustodyFence(f.team)).toBe(false);
    const first = ensure(f.team, probe([unrelated]));
    expect(first.holds).toEqual([]);
    expect(first.release).toMatchObject({
      state: 'released',
      teamName: TEAM,
      recordedPids: [LEAD_PID, MEMBER_PID],
    });
    const bytes = readFileSync(f.record, 'utf8');
    expect(hasLegacyColdCustodyFence(f.team)).toBe(true);
    const second = ensure(f.team, probe([unrelated]));
    expect(second.release).toEqual(first.release);
    expect(readFileSync(f.record, 'utf8')).toBe(bytes);
  });

  it('accepts a reused pid only when the live process provably started after the Stop', () => {
    const f = stoppedTeam();
    const reused = {
      pid: LEAD_PID,
      startedAtMs: STOPPED_MS + 60_000,
      command: '/usr/bin/vim',
      cwd: '/',
    };
    expect(ensure(f.team, probe([unrelated, reused])).release).not.toBeNull();
    const g = stoppedTeam();
    for (const startedAtMs of [STOPPED_MS - 1, STOPPED_MS + 1000, Number.NaN]) {
      const result = ensure(g.team, probe([{ ...reused, startedAtMs }]));
      expect(result).toEqual({ release: null, holds: ['recorded-pid-alive'] });
      expect(existsSync(g.record)).toBe(false);
    }
  });

  it('holds while any process names the team in argv or works inside its directory', () => {
    const f = stoppedTeam();
    for (const row of [
      { command: `node cli.js --team-name ${TEAM} --agent-id alice@${TEAM}`, cwd: '/' },
      { command: `opencode serve --dir ${f.team}/runtime`, cwd: '/' },
      { command: '/bin/zsh', cwd: join(f.team, 'runtime') },
    ]) {
      const result = ensure(
        f.team,
        probe([unrelated, { pid: 4242, startedAtMs: Date.now(), ...row }])
      );
      expect(result).toEqual({ release: null, holds: ['team-process'] });
      expect(hasLegacyColdCustodyFence(f.team)).toBe(false);
    }
    // A longer name that only shares a prefix is not this team.
    expect(
      ensure(
        f.team,
        probe([
          unrelated,
          { pid: 4242, startedAtMs: 0, command: `x --team-name ${TEAM}-copy`, cwd: '/' },
        ])
      ).release
    ).not.toBeNull();
  });

  it('holds without complete evidence: unreadable or empty table, missing or foreign markers, Windows', () => {
    const f = stoppedTeam();
    const table = (rows: () => LegacyColdCustodyProcess[]) => ensure(f.team, probe(rows)).holds;
    expect(
      table(() => {
        throw new Error('TEST-ps-failed');
      })
    ).toEqual(['process-table']);
    expect(table(() => [])).toEqual(['process-table']);
    expect(ensure(f.team, probe([unrelated], 'win32')).holds).toEqual(['platform']);
    f.write(
      'launch-freshness.json',
      JSON.stringify({ version: 1, teamName: TEAM, kind: 'launch', runId: 'r' })
    );
    expect(ensure(f.team, probe([unrelated])).holds).toEqual(['stop-marker']);
    rmSync(join(f.team, 'launch-freshness.json'));
    expect(ensure(f.team, probe([unrelated])).holds).toEqual(['stop-marker']);
    const g = stoppedTeam();
    g.write(
      'launch-stopped.json',
      JSON.stringify({ version: 1, teamName: TEAM, stopId: 'TEST-other', stoppedAt: STOPPED_AT })
    );
    expect(ensure(g.team, probe([unrelated])).holds).toEqual(['stop-marker']);
    expect(existsSync(f.record) || existsSync(g.record)).toBe(false);
  });

  it('serializes two app instances and keeps the fence when a released team changes', () => {
    const f = stoppedTeam();
    f.write(
      LEGACY_COLD_CUSTODY_RELEASE_FILE,
      JSON.stringify({
        version: 1,
        kind: 'cold-process-absence',
        state: 'pending',
        teamName: TEAM,
        nonce: 'TEST-other',
        ownerPid: process.pid,
      })
    );
    expect(ensure(f.team, probe([unrelated])).holds).toEqual(['record-busy']);
    // A pending record of a dead instance is reclaimed.
    f.write(
      LEGACY_COLD_CUSTODY_RELEASE_FILE,
      JSON.stringify({
        version: 1,
        kind: 'cold-process-absence',
        state: 'pending',
        teamName: TEAM,
        nonce: 'TEST-dead',
        ownerPid: 2 ** 22 + 17,
      })
    );
    expect(ensure(f.team, probe([unrelated])).release).not.toBeNull();
    // The pending fence is visible to legacy Launch before the process table is read.
    const g = stoppedTeam();
    let fencedDuringRead = false;
    ensure(
      g.team,
      probe(() => {
        fencedDuringRead = hasLegacyColdCustodyFence(g.team);
        return [unrelated];
      })
    );
    expect(fencedDuringRead).toBe(true);
    f.write('runtime/bob.runtime.jsonl', `${JSON.stringify({ pid: 31500 })}\n`);
    expect(ensure(f.team, probe([unrelated])).holds).toEqual(['record-changed']);
    expect(hasLegacyColdCustodyFence(f.team)).toBe(true);
    f.write(LEGACY_COLD_CUSTODY_RELEASE_FILE, '{TEST-corrupt');
    expect(ensure(f.team, probe([unrelated])).holds).toEqual(['record-invalid']);
    expect(hasLegacyColdCustodyFence(f.team)).toBe(true);
  });

  it('evaluation is read-only', () => {
    const f = stoppedTeam();
    expect(evaluateLegacyColdCustody(f.team, TEAM, probe([unrelated]))).toMatchObject({
      status: 'released',
    });
    expect(existsSync(f.record)).toBe(false);
  });
});
