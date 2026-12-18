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

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  assertNoLegacyColdCustodyFence,
  defaultLegacyColdCustodyProbe,
  ensureLegacyColdCustodyRelease,
  evaluateLegacyColdCustody,
  LEGACY_COLD_CUSTODY_RELEASE_FILE,
  type LegacyColdCustodyHoldReason,
  type LegacyColdCustodyProbe,
  type LegacyColdCustodyProcess,
  parseLegacyColdCustodyPsRows,
  runLegacyColdCustodyOperation,
} from '../../../../src/main/services/team/provisioning/LegacyColdCustodyRelease';

const spawned = vi.hoisted(() => ({
  outputs: new Map<string, { status: number | null; stdout: string }>(),
}));
vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  return {
    ...original,
    spawnSync: (command: string, ...rest: unknown[]) => {
      const fake = spawned.outputs.get(command);
      if (!fake) return (original.spawnSync as (...args: unknown[]) => unknown)(command, ...rest);
      return { status: fake.status, stdout: fake.stdout, stderr: '', error: undefined };
    },
  };
});

const TEAM = 'desktop-e2e-20261024-cancel-fixed-ordinary';
const STOPPED_AT = '2026-10-23T23:24:07.351Z';
const STOPPED_MS = Date.parse(STOPPED_AT);
const LEAD_PID = 30898;
const MEMBER_PID = 31059;
const SELF = 900_001;
function readLegacyColdCustodyNonce(team: string): string | null {
  try {
    return (
      JSON.parse(readFileSync(join(team, LEGACY_COLD_CUSTODY_RELEASE_FILE), 'utf8')) as {
        nonce: string;
      }
    ).nonce;
  } catch {
    return null;
  }
}
const roots: string[] = [];
afterEach(() => {
  spawned.outputs.clear();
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

const row = (value: Partial<LegacyColdCustodyProcess>): LegacyColdCustodyProcess => ({
  pid: 4242,
  parentPid: 1,
  startedAtMs: STOPPED_MS - 86_400_000,
  command: '/usr/bin/vim',
  cwd: '/',
  ...value,
});
const unrelated = row({ pid: 1, parentPid: 0, command: '/sbin/launchd' });
function probe(
  rows: LegacyColdCustodyProcess[] | (() => LegacyColdCustodyProcess[]),
  extra: Partial<LegacyColdCustodyProbe> = {}
): LegacyColdCustodyProbe {
  return {
    platform: 'darwin',
    selfPid: SELF,
    appExecutable: null,
    readProcessTable: typeof rows === 'function' ? rows : () => rows,
    ...extra,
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
const pendingOf = (nonce: string, ownerPid: number) =>
  JSON.stringify({
    version: 1,
    kind: 'cold-process-absence',
    state: 'pending',
    teamName: TEAM,
    nonce,
    ownerPid,
  });

describe('cold custody release for teams stopped by an earlier app version', () => {
  it('releases when every recorded pid is dead, idempotently, and fences legacy Launch', () => {
    const f = stoppedTeam();
    expect(() => assertNoLegacyColdCustodyFence(f.team)).not.toThrow();
    const first = ensure(f.team, probe([unrelated]));
    expect(first.holds).toEqual([]);
    expect(first.release).toMatchObject({
      state: 'released',
      teamName: TEAM,
      recordedPids: [LEAD_PID, MEMBER_PID],
      ownerPid: process.pid,
    });
    const bytes = readFileSync(f.record, 'utf8');
    expect(() => assertNoLegacyColdCustodyFence(f.team)).toThrow(
      expect.objectContaining({ code: 'LEGACY_COLD_CUSTODY_FENCE', state: 'released' })
    );
    expect(ensure(f.team, probe([unrelated])).release).toEqual(first.release);
    expect(readFileSync(f.record, 'utf8')).toBe(bytes);
  });

  it('accepts a reused pid only when it provably started more than 2 s after the Stop', () => {
    const f = stoppedTeam();
    const reused = row({ pid: LEAD_PID, startedAtMs: STOPPED_MS + 2001 });
    expect(ensure(f.team, probe([unrelated, reused])).release).not.toBeNull();
    const g = stoppedTeam();
    for (const startedAtMs of [STOPPED_MS - 1, STOPPED_MS + 2000, Number.NaN]) {
      expect(ensure(g.team, probe([unrelated, { ...reused, startedAtMs }]))).toEqual({
        release: null,
        holds: ['recorded-pid-alive'],
      });
      expect(existsSync(g.record)).toBe(false);
    }
  });

  it('holds while any process names the team in argv or works inside its directory', () => {
    const f = stoppedTeam();
    for (const value of [
      { command: `node cli.js --team-name ${TEAM} --agent-id alice@${TEAM}` },
      { command: `opencode serve --dir ${f.team}/runtime` },
      { command: '/bin/zsh', cwd: join(f.team, 'runtime') },
    ]) {
      expect(ensure(f.team, probe([unrelated, row(value)]))).toEqual({
        release: null,
        holds: ['team-process'],
      });
      expect(readLegacyColdCustodyNonce(f.team)).toBeNull();
    }
    // A longer name that only shares a prefix is not this team.
    expect(
      ensure(f.team, probe([unrelated, row({ command: `x --team-name ${TEAM}-copy` })])).release
    ).not.toBeNull();
  });

  it('holds on an OpenCode serve host older than the Stop only for a team with OpenCode lanes', () => {
    const host = row({ command: '/Users/u/.agent-teams/opencode serve --port 4096' });
    const f = stoppedTeam();
    expect(ensure(f.team, probe([unrelated, host])).release).not.toBeNull();
    const g = stoppedTeam();
    mkdirSync(join(g.team, '.opencode-runtime'));
    expect(ensure(g.team, probe([unrelated, host])).holds).toEqual(['opencode-host']);
    expect(
      ensure(g.team, probe([unrelated, { ...host, startedAtMs: STOPPED_MS + 60_000 }])).release
    ).not.toBeNull();
  });

  it('holds on another instance of the app but not on this process or its children', () => {
    const f = stoppedTeam();
    const app = '/Applications/Agent Teams.app/Contents/MacOS/Agent Teams';
    const self = row({ pid: SELF, command: app });
    const child = row({ pid: 5000, parentPid: SELF, command: `${app} --type=renderer` });
    const grandchild = row({ pid: 5001, parentPid: 5000, command: `${app} --type=gpu` });
    const other = row({ pid: 6000, parentPid: 1, command: app });
    const extra = { appExecutable: app };
    expect(ensure(f.team, probe([unrelated, self, child, grandchild, other], extra)).holds).toEqual(
      ['app-instance']
    );
    expect(
      ensure(f.team, probe([unrelated, self, child, grandchild], extra)).release
    ).not.toBeNull();
  });

  it('holds without complete evidence: ps/lsof failure or empty output, missing markers, Windows', () => {
    const f = stoppedTeam();
    const holdsWith = (rows: () => LegacyColdCustodyProcess[]) => ensure(f.team, probe(rows)).holds;
    expect(
      holdsWith(() => {
        throw new Error('TEST-ps-failed');
      })
    ).toEqual(['process-table']);
    expect(holdsWith(() => [])).toEqual(['process-table']);
    expect(ensure(f.team, probe([unrelated], { platform: 'win32' })).holds).toEqual(['platform']);
    // The real macOS reader: empty ps output, failed or empty lsof all refuse the table.
    const real = defaultLegacyColdCustodyProbe('darwin');
    spawned.outputs.set('ps', { status: 0, stdout: '' });
    expect(() => real.readProcessTable()).toThrow();
    spawned.outputs.set('ps', {
      status: 0,
      stdout: `  1 0 ${process.getuid!()} 01:00 /sbin/launchd\n`,
    });
    spawned.outputs.set('lsof', { status: 1, stdout: 'p1\nn/\n' });
    expect(() => real.readProcessTable()).toThrow();
    spawned.outputs.set('lsof', { status: 0, stdout: '' });
    expect(() => real.readProcessTable()).toThrow();
    spawned.outputs.set('lsof', { status: 0, stdout: 'p1\nfcwd\nn/\n' });
    expect(real.readProcessTable()).toMatchObject([{ pid: 1, parentPid: 0, cwd: '/' }]);
    expect(() =>
      parseLegacyColdCustodyPsRows('garbage\n', { kind: 'elapsed', sampledBeforeMs: 0 })
    ).toThrow();
    f.write(
      'launch-freshness.json',
      JSON.stringify({ version: 1, teamName: TEAM, kind: 'launch', runId: 'r' })
    );
    expect(ensure(f.team, probe([unrelated])).holds).toEqual(['stop-marker']);
    rmSync(join(f.team, 'launch-freshness.json'));
    expect(ensure(f.team, probe([unrelated])).holds).toEqual(['stop-marker']);
    expect(existsSync(f.record)).toBe(false);
  });

  it('elapsed start time sampled before ps is never later than the real start plus 1 s', () => {
    const [parsed] = parseLegacyColdCustodyPsRows('  7 1 501 01-02:03:04 /bin/x\n', {
      kind: 'elapsed',
      sampledBeforeMs: 100_000_000,
    });
    expect(parsed.startedAtMs).toBe(100_000_000 - (((24 + 2) * 60 + 3) * 60 + 4) * 1000);
  });

  it('serializes instances by nonce: a live pending owner is busy, a dead one is reclaimed', () => {
    const f = stoppedTeam();
    f.write(LEGACY_COLD_CUSTODY_RELEASE_FILE, pendingOf('TEST-live', process.pid));
    expect(ensure(f.team, probe([unrelated])).holds).toEqual(['record-busy']);
    expect(readLegacyColdCustodyNonce(f.team)).toBe('TEST-live');
    f.write(LEGACY_COLD_CUSTODY_RELEASE_FILE, pendingOf('TEST-dead', 2 ** 22 + 17));
    expect(ensure(f.team, probe([unrelated])).release).not.toBeNull();
    // The pending fence is visible to legacy Launch before the process table is read.
    const g = stoppedTeam();
    let fencedDuringRead: unknown;
    ensure(
      g.team,
      probe(() => {
        try {
          assertNoLegacyColdCustodyFence(g.team);
        } catch (error) {
          fencedDuringRead = (error as { state?: string }).state;
        }
        return [unrelated];
      })
    );
    expect(fencedDuringRead).toBe('pending');
  });

  it('keeps the fence for a changed or torn record and gives legacy Launch a manual exit', () => {
    const f = stoppedTeam();
    expect(ensure(f.team, probe([unrelated])).release).not.toBeNull();
    f.write('runtime/bob.runtime.jsonl', `${JSON.stringify({ pid: 31500 })}\n`);
    expect(ensure(f.team, probe([unrelated])).holds).toEqual(['record-changed']);
    expect(readLegacyColdCustodyNonce(f.team)).toEqual(expect.any(String));
    f.write(LEGACY_COLD_CUSTODY_RELEASE_FILE, '{"version":1,"kind":"cold-process-abs');
    expect(ensure(f.team, probe([unrelated])).holds).toEqual(['record-invalid']);
    expect(() => assertNoLegacyColdCustodyFence(f.team)).toThrow(
      expect.objectContaining({
        state: 'unreadable',
        message: expect.stringContaining(f.record),
      })
    );
    // Deleting the record after checking for live processes is the documented exit.
    rmSync(f.record);
    expect(() => assertNoLegacyColdCustodyFence(f.team)).not.toThrow();
  });

  it('withdraws exactly the records its own operation published, by nonce', async () => {
    const parent = stoppedTeam(),
      child = stoppedTeam(),
      other = stoppedTeam();
    // Published by another operation (for example a concurrent family import) before ours.
    const foreign = ensure(other.team, probe([unrelated])).release!;
    const refused = { ok: false as const };
    await runLegacyColdCustodyOperation(
      () => {
        ensure(parent.team, probe([unrelated]));
        ensure(child.team, probe([unrelated]));
        // Re-verifying the foreign record does not make it ours.
        expect(ensure(other.team, probe([unrelated])).release).toEqual(foreign);
        return Promise.resolve(refused);
      },
      () => true
    );
    expect(existsSync(parent.record)).toBe(false);
    expect(existsSync(child.record)).toBe(false);
    expect(readLegacyColdCustodyNonce(other.team)).toBe(foreign.nonce);
    // A kept outcome leaves every record; a throwing operation withdraws.
    await runLegacyColdCustodyOperation(
      () => Promise.resolve(ensure(parent.team, probe([unrelated])).release),
      () => false
    );
    expect(existsSync(parent.record)).toBe(true);
    await expect(
      runLegacyColdCustodyOperation(
        () => {
          ensure(child.team, probe([unrelated]));
          return Promise.reject(new Error('TEST-threw'));
        },
        (outcome) => !outcome.ok
      )
    ).rejects.toThrow('TEST-threw');
    expect(existsSync(child.record)).toBe(false);
  });

  it('evaluation is read-only', () => {
    const f = stoppedTeam();
    expect(evaluateLegacyColdCustody(f.team, TEAM, probe([unrelated]))).toMatchObject({
      status: 'released',
    });
    expect(existsSync(f.record)).toBe(false);
  });
});
