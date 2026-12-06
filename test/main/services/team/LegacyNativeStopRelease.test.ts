// @vitest-environment node
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLegacySourceWriteAdmissionPolicy } from '../../../../src/main/composition/legacySourceWriteAdmission';
import { nativeReleaseDigest } from '../../../../src/main/services/team/provisioning/LegacyNativeStopCensus';
import * as nativeCensus from '../../../../src/main/services/team/provisioning/LegacyNativeStopCensus';
import {
  captureLegacyNativeStopPublication,
  captureTrackedLegacyNativeStopPublication,
} from '../../../../src/main/services/team/provisioning/LegacyNativeStopPublication';
import {
  captureLegacyNativeStop,
  isCurrentLegacyNativeStopRelease,
  type LegacyNativeStopRelease,
  type LegacyNativeStopRun,
  readLegacyNativeStopRelease,
  selectLegacyNativeStopReleaseProof,
} from '../../../../src/main/services/team/provisioning/LegacyNativeStopRelease';
import { applyConfigPostLaunchMaterialization } from '../../../../src/main/services/team/provisioning/TeamProvisioningConfigMaterialization';
import {
  captureTeamFilePublication,
  restrictTeamFileWritePolicy,
} from '../../../../src/main/services/team/teamFileWritePolicy';
import {
  captureCliProcessStop,
  readVerifiedCliProcessRelease,
  recordOwnedUnixProcessGroup,
  recordVerifiedCliProcessRelease,
} from '../../../../src/main/utils/cliProcessCustody';

import type { TeamLaunchStopAuthority } from '../../../../src/main/services/team/TeamLaunchStateStore';
import type { ChildProcess } from 'node:child_process';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-m16-native-release-')));
  roots.push(root);
  const teamName = 'TEST-native-team',
    teamDir = join(root, teamName),
    runId = 'TEST-run';
  mkdirSync(teamDir);
  const child = { pid: 44101 } as ChildProcess;
  const identity = {
    pid: child.pid!,
    parentPid: 1,
    processGroupId: child.pid!,
    startIdentity: 'TEST-captured-birth',
  };
  recordOwnedUnixProcessGroup(child, identity);
  const write = (file: string, value: unknown) =>
    writeFileSync(join(teamDir, file), JSON.stringify(value));
  write('config.json', {
    name: teamName,
    leadAgentId: `team-lead@${teamName}`,
    leadSessionId: 'TEST-session',
    members: [
      {
        name: 'team-lead',
        agentType: 'team-lead',
        agentId: `team-lead@${teamName}`,
        providerId: 'anthropic',
      },
    ],
  });
  write('members.meta.json', { version: 1, members: [] });
  write('team.meta.json', { version: 1, cwd: '/TEST/workspace', createdAt: 1 });
  write('launch-state.json', {
    version: 2,
    teamName,
    publicationRunId: runId,
    leadSessionId: 'TEST-session',
    expectedMembers: [],
    members: {},
  });
  write('launch-freshness.json', { version: 1, teamName, kind: 'launch', runId });
  const run: LegacyNativeStopRun = {
    teamName,
    runId,
    child,
    detectedSessionId: 'TEST-session',
    expectedMembers: [],
    allEffectiveMembers: [],
    mixedSecondaryLanes: [],
    request: { providerId: 'anthropic', members: [] },
  };
  let current = true;
  const capture = () => captureLegacyNativeStop(root, run, () => current);
  const publish = (proof: LegacyNativeStopRelease) => {
    write('launch-stopped.json', {
      version: 1,
      teamName,
      stopId: 'TEST-stop',
      nativeRelease: proof,
    });
    write('launch-freshness.json', {
      version: 1,
      teamName,
      kind: 'stop',
      stopId: 'TEST-stop',
      stoppedRunId: runId,
      nativeReleaseOwnerIncarnation: proof.process.ownerIncarnation,
      nativeReleaseDigest: nativeReleaseDigest(proof),
    });
  };
  return {
    root,
    teamName,
    teamDir,
    child,
    identity,
    run,
    write,
    capture,
    publish,
    revoke: () => {
      current = false;
    },
  };
}

function materializeCurrentSoloConfig(f: ReturnType<typeof fixture>): Record<string, unknown> {
  const config = JSON.parse(readFileSync(join(f.teamDir, 'config.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  applyConfigPostLaunchMaterialization({
    teamName: f.teamName,
    config,
    projectPath: '/TEST/workspace',
    newSessionId: 'TEST-session',
    sessionHistory: [],
    language: 'en',
    launchState: { providerId: 'anthropic', model: 'claude-sonnet-4-6', members: [] },
  });
  f.write('config.json', config);
  return config;
}

describe('native Stop first-refusal observation', () => {
  const options = (f: ReturnType<typeof fixture>) => ({
    teamsBasePath: f.root,
    run: f.run,
    current: () => true,
    beginStop: async (): Promise<TeamLaunchStopAuthority> => ({
      teamName: f.teamName,
      stopIntent: 1,
      freshness: { version: 1, teamName: f.teamName, kind: 'launch', runId: f.run.runId },
    }),
    publishStopped: vi.fn(async () => true),
  });
  const diagnostic = (f: ReturnType<typeof fixture>, stage: string, reason = 'rejected') => ({
    schemaVersion: 1,
    targetDigest: nativeReleaseDigest({ teamName: f.teamName, runId: f.run.runId }),
    stage,
    reason,
  });

  it('records the actual missing process proof once without extra authority or census reads', async () => {
    const f = fixture(),
      order: string[] = [],
      base = options(f);
    const current = vi.fn(() => {
      order.push('owner');
      return true;
    });
    const isCurrentAttempt = vi.fn(() => {
      order.push('attempt');
      return true;
    });
    const onRefusal = vi.fn(() => {
      order.push('observer');
    });
    const census = vi.spyOn(nativeCensus, 'readLegacyNativeCensus');
    try {
      const attempt = captureLegacyNativeStopPublication({
        ...base,
        current,
        isCurrentAttempt,
        onRefusal,
      })!;
      current.mockClear();
      isCurrentAttempt.mockClear();
      census.mockClear();
      order.length = 0;
      const completed = attempt.complete();
      expect(attempt.complete()).toBe(completed);
      await expect(completed).resolves.toBe(false);
      expect(order).toEqual(['owner', 'attempt', 'owner', 'observer']);
      expect(current).toHaveBeenCalledTimes(2);
      expect(isCurrentAttempt).toHaveBeenCalledTimes(1);
      expect(census).not.toHaveBeenCalled();
      expect(base.publishStopped).not.toHaveBeenCalled();
      expect(onRefusal).toHaveBeenCalledExactlyOnceWith(diagnostic(f, 'proof-process-release'));
    } finally {
      census.mockRestore();
    }
  });

  it.each([
    { fault: 'admission-error', stage: 'admission', reason: 'exception' },
    { fault: 'owner', stage: 'completion-owner', reason: 'rejected' },
    { fault: 'freshness', stage: 'completion-freshness', reason: 'rejected' },
    { fault: 'marker', stage: 'proof-census', reason: 'backup-identity' },
    { fault: 'drained', stage: 'completion-work-sync', reason: 'exception' },
    { fault: 'pending', stage: 'completion-work-sync', reason: 'work-sync-pending' },
    { fault: 'readback', stage: 'publication', reason: 'rejected' },
    { fault: 'late-owner', stage: 'publication-owner', reason: 'rejected' },
    { fault: 'publish-error', stage: 'publication', reason: 'exception' },
  ])(
    'reports the observed $fault boundary without disclosing private values',
    async ({ fault, stage, reason }) => {
      const f = fixture(),
        base = options(f);
      let current = true;
      const onRefusal = vi.fn(() => {
        if (fault === 'publish-error') throw new Error('TEST observer failed');
      });
      const attempt = captureLegacyNativeStopPublication({
        ...base,
        current: () => current,
        onRefusal,
        ...(fault === 'admission-error'
          ? {
              beginStop: async () => {
                throw new Error('TEST-private-admission');
              },
            }
          : {}),
        ...(fault === 'freshness'
          ? {
              beginStop: async () => ({
                ...(await base.beginStop()),
                freshness: {
                  version: 1 as const,
                  teamName: f.teamName,
                  kind: 'launch' as const,
                  runId: 'TEST-private-successor',
                },
              }),
            }
          : {}),
        ...(['drained', 'pending'].includes(fault)
          ? {
              captureSourceFence: () => ({
                drain: async () => {},
                release: () => {},
                assertDrained: () => {
                  throw new Error(
                    fault === 'pending'
                      ? 'Legacy source has pending WorkSync maintenance'
                      : '/TEST/private/token=not-for-diagnostics'
                  );
                },
              }),
            }
          : {}),
        publishStopped: async () => {
          if (fault === 'publish-error') throw new Error('/TEST/private/token=not-for-diagnostics');
          if (fault === 'late-owner') current = false;
          return fault !== 'readback';
        },
      })!;
      recordVerifiedCliProcessRelease(f.child, [f.identity]);
      if (fault === 'owner') current = false;
      if (fault === 'marker') {
        const config = JSON.parse(readFileSync(join(f.teamDir, 'config.json'), 'utf8'));
        f.write('config.json', { ...config, _backupIdentityId: 'TEST-private-marker' });
      }
      await expect(attempt.complete()).resolves.toBe(false);
      await expect(attempt.complete()).resolves.toBe(false);
      expect(onRefusal).toHaveBeenCalledExactlyOnceWith(diagnostic(f, stage, reason));
      const wire = JSON.stringify(onRefusal.mock.calls);
      for (const secret of [
        f.teamName,
        f.run.runId,
        'TEST-session',
        f.root,
        'not-for-diagnostics',
        'TEST-private-marker',
        'TEST-private-successor',
      ])
        expect(wire).not.toContain(secret);
    }
  );

  it.each(['code', 'message'])(
    'does not invoke an error %s accessor at the diagnostic boundary',
    async (property) => {
      const f = fixture(),
        onRefusal = vi.fn();
      let accesses = 0;
      const failure = new Error('TEST-private-error-text');
      Object.defineProperty(failure, property, {
        get() {
          accesses++;
          throw new Error('TEST-private-getter-text');
        },
      });
      const attempt = captureLegacyNativeStopPublication({
        ...options(f),
        onRefusal,
        publishStopped: async () => {
          throw failure;
        },
      })!;
      recordVerifiedCliProcessRelease(f.child, [f.identity]);
      await expect(attempt.complete()).resolves.toBe(false);
      expect(accesses).toBe(0);
      expect(onRefusal).toHaveBeenCalledExactlyOnceWith(diagnostic(f, 'publication', 'exception'));
    }
  );

  it('keeps the original successful predicate order and emits no refusal', async () => {
    const f = fixture(),
      order: string[] = [],
      base = options(f),
      onRefusal = vi.fn();
    const readCensus = nativeCensus.readLegacyNativeCensus;
    const census = vi
      .spyOn(nativeCensus, 'readLegacyNativeCensus')
      .mockImplementation((...args) => {
        order.push('census');
        return readCensus(...args);
      });
    const current = vi.fn(() => {
      order.push('owner');
      return true;
    });
    const isCurrentAttempt = vi.fn(() => {
      order.push('attempt');
      return true;
    });
    const publishStopped = vi.fn(async () => {
      order.push('publish');
      return true;
    });
    try {
      const attempt = captureLegacyNativeStopPublication({
        ...base,
        current,
        isCurrentAttempt,
        publishStopped,
        onRefusal,
      })!;
      recordVerifiedCliProcessRelease(f.child, [f.identity]);
      current.mockClear();
      isCurrentAttempt.mockClear();
      census.mockClear();
      order.length = 0;
      await expect(attempt.complete()).resolves.toBe(true);
      expect(order).toEqual([
        'owner',
        'attempt',
        'owner',
        'census',
        'owner',
        'publish',
        'owner',
        'attempt',
      ]);
      expect(current).toHaveBeenCalledTimes(4);
      expect(isCurrentAttempt).toHaveBeenCalledTimes(2);
      expect(census).toHaveBeenCalledTimes(1);
      expect(publishStopped).toHaveBeenCalledTimes(1);
      expect(onRefusal).not.toHaveBeenCalled();
    } finally {
      census.mockRestore();
    }
  });

  it('binds observations to each explicit attempt while reusing the original pending capture', async () => {
    const f = fixture(),
      base = options(f),
      firstObserver = vi.fn(),
      retryObserver = vi.fn();
    const first = captureLegacyNativeStopPublication({ ...base, onRefusal: firstObserver })!;
    await expect(first.complete()).resolves.toBe(false);
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    rmSync(join(f.teamDir, 'launch-state.json'));
    const retry = captureLegacyNativeStopPublication({
      ...base,
      onRefusal: retryObserver,
      publishStopped: async () => false,
    })!;
    await expect(retry.complete()).resolves.toBe(false);
    expect(firstObserver).toHaveBeenCalledExactlyOnceWith(diagnostic(f, 'proof-process-release'));
    expect(retryObserver).toHaveBeenCalledExactlyOnceWith(diagnostic(f, 'publication'));
    const successObserver = vi.fn();
    const finalAttempt = captureLegacyNativeStopPublication({
      ...base,
      onRefusal: successObserver,
    })!;
    await expect(finalAttempt.complete()).resolves.toBe(true);
    expect(successObserver).not.toHaveBeenCalled();
    expect(captureLegacyNativeStopPublication({ ...base, run: { ...f.run } })).toBeNull();
  });
});

describe('bounded old Desktop native release proof (no native process execution)', () => {
  const changeMarker = (f: ReturnType<typeof fixture>, marker: unknown) => {
    const config = JSON.parse(readFileSync(join(f.teamDir, 'config.json'), 'utf8'));
    if (marker === undefined) delete config._backupIdentityId;
    else config._backupIdentityId = marker;
    f.write('config.json', config);
  };

  it('qualifies the current post-launch solo config only after its exact owned Stop release', () => {
    const f = fixture();
    const config = materializeCurrentSoloConfig(f);
    expect(config).toMatchObject({
      sessionHistory: ['TEST-session'],
      language: 'en',
      projectPathHistory: ['/TEST/workspace'],
    });
    const attempt = f.capture();
    expect(attempt).not.toBeNull();
    expect(attempt!.complete()).toBeNull();
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    const proof = attempt!.complete();
    expect(proof).not.toBeNull();
    f.publish(proof!);
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toEqual(proof);

    f.write('config.json', { ...config, sessionHistory: ['TEST-session', 'TEST-foreign-session'] });
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
  });

  it('fences transcript publications before and after the actual cold Stop receipt', async () => {
    const f = fixture();
    materializeCurrentSoloConfig(f);
    const cache = join(f.teamDir, 'cache', 'transcript-affinity');
    mkdirSync(cache, { recursive: true });
    const cacheFile = join(cache, 'TEST-project.json');
    writeFileSync(cacheFile, '{"original":true}');
    const source = createLegacySourceWriteAdmissionPolicy({
      teamsRoot: f.root,
      selectedHost: true,
      isCurrentOwner: () => true,
      withIdentityFence: (_teamName, operation) => operation(),
    });
    const policy = restrictTeamFileWritePolicy(
      () => Promise.resolve(true),
      () => source,
      () => true
    );
    const beforeStop = captureTeamFilePublication(policy, f.teamName);
    await beforeStop(async () => writeFileSync(cacheFile, '{"original":"updated"}'));
    expect(readFileSync(cacheFile, 'utf8')).toBe('{"original":"updated"}');

    const capturedBeforeRelease = captureTeamFilePublication(policy, f.teamName);
    const attempt = f.capture()!;
    expect(attempt).not.toBeNull();
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    const proof = attempt.complete()!;
    expect(proof).not.toBeNull();
    f.publish(proof);
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toEqual(proof);
    expect(source.capture(f.teamName).kind).toBe('read-only');
    const configBefore = readFileSync(join(f.teamDir, 'config.json'));
    const bytesBefore = readFileSync(cacheFile);
    const write = vi.fn(async () => {
      writeFileSync(cacheFile, '{}');
      writeFileSync(join(f.teamDir, 'config.json'), '{}');
    });

    await expect(capturedBeforeRelease(write)).rejects.toThrow('read-only');
    await captureTeamFilePublication(policy, f.teamName)(write);
    expect(write).not.toHaveBeenCalled();
    expect(readFileSync(cacheFile)).toEqual(bytesBefore);
    expect(readFileSync(join(f.teamDir, 'config.json'))).toEqual(configBefore);
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toEqual(proof);
  });

  it.each([
    { name: 'foreign session history', patch: { sessionHistory: ['TEST-foreign-session'] } },
    { name: 'mixed session history', patch: { sessionHistory: ['TEST-session', 'TEST-foreign'] } },
    { name: 'non-array session history', patch: { sessionHistory: { sessionId: 'TEST-session' } } },
    { name: 'non-text language', patch: { language: 7 } },
    { name: 'null language', patch: { language: null } },
    { name: 'non-array path history', patch: { projectPathHistory: '/TEST/workspace' } },
    { name: 'non-text path history', patch: { projectPathHistory: ['/TEST/workspace', null] } },
    { name: 'nested native path data', patch: { projectPathHistory: [{ pid: 44101 }] } },
  ])('refuses current solo config with $name', ({ patch }) => {
    const f = fixture();
    const config = materializeCurrentSoloConfig(f);
    f.write('config.json', { ...config, ...patch });
    expect(f.capture()).toBeNull();
  });

  it('keeps unqualified work-sync artifacts outside a current solo Stop proof', () => {
    const f = fixture();
    materializeCurrentSoloConfig(f);
    const attempt = f.capture();
    expect(attempt).not.toBeNull();
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    const proof = attempt!.complete();
    expect(proof).not.toBeNull();
    f.publish(proof!);
    mkdirSync(join(f.teamDir, '.member-work-sync'));
    f.write('.member-work-sync/sqlite-fallback-replica.json', { schemaVersion: 1, state: 'clean' });
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
    expect(attempt!.complete()).toBeNull();
  });
  it('keeps the original absent-marker digest bytes and private proof shape unchanged', () => {
    const f = fixture(),
      attempt = f.capture()!;
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    const proof = attempt.complete()!;
    expect(proof.census).toEqual({
      directory: expect.any(Object),
      nativeDigest: '3a92d6b165366406f7999a902f33f6469825c3ac2797a532f078d08c69c58865',
    });
    f.publish(proof);
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toEqual(proof);
  });
  it('pins an exact opaque non-UUID backup marker in capture and cold proof digest', () => {
    const f = fixture();
    changeMarker(f, 'opaque backup identity: original');
    const bytes = readFileSync(join(f.teamDir, 'config.json'));
    const attempt = f.capture()!;
    expect(attempt).not.toBeNull();
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    const proof = attempt.complete()!;
    expect(proof.census.nativeDigest).not.toBe(
      '3a92d6b165366406f7999a902f33f6469825c3ac2797a532f078d08c69c58865'
    );
    f.publish(proof);
    expect(isCurrentLegacyNativeStopRelease(f.teamDir, proof, true)).toBe(true);
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toEqual(proof);
    expect(readFileSync(join(f.teamDir, 'config.json'))).toEqual(bytes);
  });
  it.each([null, 7, {}, [], '', ' ', ' padded', 'padded '])(
    'refuses an invalid present backup marker %j without normalization',
    (marker) => {
      const f = fixture();
      changeMarker(f, marker);
      expect(f.capture()).toBeNull();
    }
  );
  it.each([
    [undefined, 'new opaque identity'],
    ['original opaque identity', 'replacement identity'],
    ['original opaque identity', undefined],
  ])('refuses backup marker replacement before complete (%j -> %j)', (original, replacement) => {
    const f = fixture();
    changeMarker(f, original);
    const attempt = f.capture()!;
    expect(attempt).not.toBeNull();
    changeMarker(f, replacement);
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    expect(attempt.complete()).toBeNull();
  });
  it.each([
    [undefined, 'new opaque identity'],
    ['original opaque identity', 'replacement identity'],
    ['original opaque identity', undefined],
  ])(
    'invalidates a published proof on backup marker replacement (%j -> %j)',
    (original, replacement) => {
      const f = fixture();
      changeMarker(f, original);
      const attempt = f.capture()!;
      recordVerifiedCliProcessRelease(f.child, [f.identity]);
      const proof = attempt.complete()!;
      f.publish(proof);
      expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toEqual(proof);
      changeMarker(f, replacement);
      expect(isCurrentLegacyNativeStopRelease(f.teamDir, proof, true)).toBe(false);
      expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
    }
  );
  it('refuses marker replacement between original config capture and initial census', () => {
    const f = fixture();
    changeMarker(f, 'original identity');
    const originalRead = nativeCensus.readLegacyNativeCensus;
    const spy = vi
      .spyOn(nativeCensus, 'readLegacyNativeCensus')
      .mockImplementationOnce((...args) => {
        changeMarker(f, 'replacement identity');
        return originalRead(...args);
      });
    try {
      expect(f.capture()).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
  it('does not admit another spelling or arbitrary config metadata with the marker', () => {
    const f = fixture();
    changeMarker(f, 'original identity');
    const config = JSON.parse(readFileSync(join(f.teamDir, 'config.json'), 'utf8'));
    f.write('config.json', { ...config, _backupidentityid: 'other' });
    expect(f.capture()).toBeNull();
  });

  it('permits final old-run map cleanup but never lets a late successor child inherit its proof', async () => {
    for (const replacement of [false, true]) {
      const f = fixture(),
        runs = new Map([[f.run.runId, f.run]]);
      const publishStopped = vi.fn(async () => true);
      const attempt = captureTrackedLegacyNativeStopPublication(f.teamName, {
        getTeamsBasePath: () => f.root,
        getTrackedRunId: () => (runs.has('TEST-run') ? 'TEST-run' : null),
        runs,
        hasOtherRuntimeOwner: () => false,
        beginStop: async () => ({
          teamName: f.teamName,
          stopIntent: 1,
          freshness: { version: 1, teamName: f.teamName, kind: 'launch', runId: 'TEST-run' },
        }),
        publishStopped,
      })!;
      recordVerifiedCliProcessRelease(f.child, [f.identity]);
      const completed = attempt.complete();
      if (replacement) f.run.child = { pid: 44102 } as ChildProcess;
      else runs.delete('TEST-run');
      await completed;
      expect(publishStopped).toHaveBeenCalledTimes(replacement ? 0 : 1);
    }
  });
  it('captures before the admission await and publishes once only after strict stop and final authority', async () => {
    const f = fixture();
    let resolve!: (authority: TeamLaunchStopAuthority) => void;
    const admission = new Promise<TeamLaunchStopAuthority>((done) => {
      resolve = done;
    });
    const beginStop = vi.fn(() => admission),
      publishStopped = vi.fn<
        (
          teamName: string,
          authority: TeamLaunchStopAuthority,
          proof: LegacyNativeStopRelease
        ) => Promise<boolean>
      >(async () => true);
    const attempt = captureLegacyNativeStopPublication({
      teamsBasePath: f.root,
      run: f.run,
      current: () => true,
      beginStop,
      publishStopped,
    })!;
    expect(beginStop).toHaveBeenCalledExactlyOnceWith(f.teamName);
    const completed = attempt.complete();
    expect(attempt.complete()).toBe(completed);
    await Promise.resolve();
    expect(publishStopped).not.toHaveBeenCalled();
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    resolve({
      teamName: f.teamName,
      stopIntent: 1,
      freshness: { version: 1, teamName: f.teamName, kind: 'launch', runId: 'TEST-run' },
    });
    await completed;
    expect(publishStopped).toHaveBeenCalledTimes(1);
    expect(publishStopped.mock.calls[0]![2]).toMatchObject({
      target: { runId: 'TEST-run', sessionId: 'TEST-session' },
    });
  });
  it('suppresses late publication on owner revocation or changed original admission', async () => {
    const f = fixture();
    let current = true;
    const publishStopped = vi.fn(async () => true);
    const attempt = captureLegacyNativeStopPublication({
      teamsBasePath: f.root,
      run: f.run,
      current: () => current,
      beginStop: async () => ({
        teamName: f.teamName,
        stopIntent: 1,
        freshness: { version: 1, teamName: f.teamName, kind: 'launch', runId: 'TEST-successor' },
      }),
      publishStopped,
    })!;
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    await attempt.complete();
    expect(publishStopped).not.toHaveBeenCalled();
    const revoked = captureLegacyNativeStopPublication({
      teamsBasePath: f.root,
      run: f.run,
      current: () => current,
      beginStop: async () => ({
        teamName: f.teamName,
        stopIntent: 2,
        freshness: { version: 1, teamName: f.teamName, kind: 'launch', runId: 'TEST-run' },
      }),
      publishStopped,
    })!;
    current = false;
    await revoked.complete();
    expect(publishStopped).not.toHaveBeenCalled();
  });
  it('retains the original capture across partial stopped publication without re-adopting a run', async () => {
    const f = fixture();
    const options = {
      teamsBasePath: f.root,
      run: f.run,
      current: () => true,
      beginStop: async (): Promise<TeamLaunchStopAuthority> => ({
        teamName: f.teamName,
        stopIntent: 1,
        freshness: { version: 1, teamName: f.teamName, kind: 'launch', runId: 'TEST-run' },
      }),
      publishStopped: async () => false,
    };
    const first = captureLegacyNativeStopPublication(options)!;
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    expect(await first.complete()).toBe(false);
    rmSync(join(f.teamDir, 'launch-state.json'));
    f.write('launch-freshness.json', {
      version: 1,
      teamName: f.teamName,
      kind: 'stop',
      stopId: 'TEST-partial-stop',
      stoppedRunId: 'TEST-run',
    });
    const publishStopped = vi.fn(async () => true);
    const retry = captureLegacyNativeStopPublication({
      ...options,
      beginStop: async () => ({
        teamName: f.teamName,
        stopIntent: 2,
        freshness: {
          version: 1,
          teamName: f.teamName,
          kind: 'stop',
          stopId: 'TEST-partial-stop',
          stoppedRunId: 'TEST-run',
        },
      }),
      publishStopped,
    })!;
    expect(await retry.complete()).toBe(true);
    expect(publishStopped.mock.calls).toHaveLength(1);
    const copiedRun = { ...f.run };
    expect(captureLegacyNativeStopPublication({ ...options, run: copiedRun })).toBeNull();
  });
  it('returns unconfirmed release when publication is unavailable', async () => {
    const f = fixture(),
      unavailable = vi.fn();
    const attempt = captureLegacyNativeStopPublication({
      teamsBasePath: f.root,
      run: f.run,
      current: () => true,
      beginStop: async () => ({
        teamName: f.teamName,
        stopIntent: 1,
        freshness: { version: 1, teamName: f.teamName, kind: 'launch', runId: 'TEST-run' },
      }),
      publishStopped: async () => {
        throw new Error('TEST-unavailable');
      },
      unavailable,
    })!;
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    await expect(attempt.complete()).resolves.toBe(false);
    expect(unavailable).toHaveBeenCalledTimes(1);
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
  });
  it('requires original owner capture plus the exact strict-stop acknowledgement, not a serialized capability', () => {
    const f = fixture(),
      attempt = f.capture()!;
    expect(attempt).not.toBeNull();
    expect(attempt.complete()).toBeNull();
    const captured = captureCliProcessStop(f.child)!;
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    expect(readVerifiedCliProcessRelease({ ...captured })).toBeNull();
    expect(attempt.complete()).toMatchObject({
      target: { runId: 'TEST-run', sessionId: 'TEST-session', rootPid: f.child.pid },
      process: { rootStartIdentity: f.identity.startIdentity },
    });
    const proof = attempt.complete()!;
    expect(isCurrentLegacyNativeStopRelease(f.teamDir, proof, true)).toBe(true);
    expect(isCurrentLegacyNativeStopRelease(f.teamDir, structuredClone(proof), true)).toBe(false);
    recordOwnedUnixProcessGroup(f.child, { ...f.identity, startIdentity: 'TEST-successor-birth' });
    expect(readVerifiedCliProcessRelease(captured)).toBeNull();
    expect(attempt.complete()).toBeNull();
  });
  it('captures immutable bindings before awaits and fences revoked ownership', () => {
    const f = fixture(),
      attempt = f.capture()!;
    f.run.detectedSessionId = 'TEST-mutated-session';
    f.run.runId = 'TEST-mutated-run';
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    expect(attempt.complete()!.target).toMatchObject({
      runId: 'TEST-run',
      sessionId: 'TEST-session',
    });
    f.revoke();
    expect(attempt.complete()).toBeNull();
  });
  it('never upgrades absent capture, non-owned groups or uncovered member/provider/pane inventories', () => {
    const f = fixture();
    for (const patch of [
      { child: { pid: 44102 } as ChildProcess },
      { expectedMembers: ['alice'] },
      { allEffectiveMembers: [{}] },
      { mixedSecondaryLanes: [{}] },
      { request: { providerId: 'opencode', members: [] } },
    ])
      expect(captureLegacyNativeStop(f.root, { ...f.run, ...patch }, () => true)).toBeNull();
    const config = JSON.parse(readFileSync(join(f.teamDir, 'config.json'), 'utf8'));
    config.members[0].tmuxPaneId = '%TEST-pane';
    f.write('config.json', config);
    expect(f.capture()).toBeNull();
  });
  it('reads a complete cold proof only with exact original stop/freshness/incarnation and native census', () => {
    const f = fixture(),
      attempt = f.capture()!;
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    const proof = attempt.complete()!;
    const live = selectLegacyNativeStopReleaseProof({
      teamDir: f.teamDir,
      teamName: f.teamName,
      freshness: { kind: 'launch', runId: 'TEST-run' },
      provided: proof,
    });
    expect(live).not.toBeNull();
    expect(() => live!.assertCurrent()).not.toThrow();
    expect(
      selectLegacyNativeStopReleaseProof({
        teamDir: f.teamDir,
        teamName: f.teamName,
        freshness: { kind: 'launch', runId: 'TEST-run' },
        provided: structuredClone(proof),
      })
    ).toBeNull();
    f.publish(proof);
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toEqual(proof);
    expect(
      selectLegacyNativeStopReleaseProof({
        teamDir: f.teamDir,
        teamName: f.teamName,
        freshness: { kind: 'stop', stoppedRunId: 'TEST-run' },
      })
    ).not.toBeNull();
    const savedFreshness = JSON.parse(
      readFileSync(join(f.teamDir, 'launch-freshness.json'), 'utf8')
    );
    f.write('launch-freshness.json', {
      ...savedFreshness,
      nativeReleaseOwnerIncarnation: 'TEST-other-incarnation',
    });
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
    f.publish(proof);
    f.write('launch-freshness.json', {
      version: 1,
      teamName: f.teamName,
      kind: 'launch',
      runId: 'TEST-successor',
    });
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
    f.publish(proof);
    f.write('launch-stopped.json', {
      version: 1,
      teamName: f.teamName,
      stopId: 'TEST-other-stop',
      nativeRelease: proof,
    });
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
    f.publish(proof);
    f.write('bootstrap-state.json', { sessionId: 'TEST-foreign-session' });
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
    expect(() => live!.assertCurrent()).toThrow('Native stop release authority changed');
  });
  it('cannot bless a same-name Team replacement or native artifact changes after stop', () => {
    const f = fixture(),
      attempt = f.capture()!;
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    const proof = attempt.complete()!;
    f.publish(proof);
    renameSync(f.teamDir, `${f.teamDir}-original`);
    mkdirSync(f.teamDir);
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
    expect(attempt.complete()).toBeNull();
  });
});

// Literal completed-create metadata from artifact15289551996. Only the TEST target
// team/run/PID is substituted; these timestamps never stand in for OS process birth.
function writeCompletedBootstrapFixture(
  teamDir: string,
  target: { teamName: string; runId: string; rootPid: number }
) {
  const state: Record<string, unknown> = {
    version: 1,
    runId: target.runId,
    requestHash: '01f786f5d7a8a96297ac7e47492de7cd912df8b57c8569702afb03fffeef8b71',
    teamName: target.teamName,
    mode: 'create',
    ownerPid: target.rootPid,
    ownerStartedAt: 1795914746781,
    phase: 'completed',
    phaseEnteredAt: 1795914746907,
    startedAt: 1795914746781,
    updatedAt: 1795914746922,
    realTaskSubmissionState: 'submitted',
    members: [],
    terminal: { status: 'completed', finishedAt: 1795914746907 },
  };
  const journal: Record<string, unknown>[] = [
    { ts: 1795914746781, type: 'phase', runId: target.runId, phase: 'validating_spec' },
    { ts: 1795914746787, type: 'phase', runId: target.runId, phase: 'loading_existing_state' },
    { ts: 1795914746880, type: 'phase', runId: target.runId, phase: 'acquiring_bootstrap_lock' },
    {
      ts: 1795914746883,
      type: 'lock',
      runId: target.runId,
      action: 'acquired',
      ownerPid: target.rootPid,
    },
    { ts: 1795914746890, type: 'phase', runId: target.runId, phase: 'creating_team' },
    { ts: 1795914746900, type: 'phase', runId: target.runId, phase: 'spawning_members' },
    { ts: 1795914746904, type: 'phase', runId: target.runId, phase: 'auditing_truth' },
    {
      ts: 1795914746907,
      type: 'lock',
      runId: target.runId,
      action: 'released',
      ownerPid: target.rootPid,
    },
    { ts: 1795914746907, type: 'terminal', runId: target.runId, status: 'completed' },
    {
      ts: 1795914746918,
      type: 'real_task',
      runId: target.runId,
      state: 'unknown',
      detail: 'runtime is preparing the first real user task',
    },
    {
      ts: 1795914746922,
      type: 'real_task',
      runId: target.runId,
      state: 'submitted',
      detail: 'runtime queued the first real user task',
    },
  ];
  const save = () => {
    writeFileSync(join(teamDir, 'bootstrap-state.json'), JSON.stringify(state));
    writeFileSync(
      join(teamDir, 'bootstrap-journal.jsonl'),
      journal.map((event) => JSON.stringify(event)).join('\n') + '\n'
    );
  };
  save();
  return { state, journal, save };
}

describe('ordinary completed CLI metadata retains native Stop authority', () => {
  const bootstrap = (f: ReturnType<typeof fixture>) =>
    writeCompletedBootstrapFixture(f.teamDir, {
      teamName: f.teamName,
      runId: f.run.runId,
      rootPid: f.identity.pid,
    });
  const changeLead = (f: ReturnType<typeof fixture>, patch: Record<string, unknown>) => {
    const config = nativeCensus.readNativeRecord(join(f.teamDir, 'config.json'));
    if (!Array.isArray(config.members) || config.members.length !== 1)
      throw new Error('TEST expected the original solo lead');
    Object.assign(nativeCensus.nativeRecord(config.members[0]), patch);
    f.write('config.json', config);
  };
  const completeOriginal = (f: ReturnType<typeof fixture>) => {
    const attempt = f.capture();
    expect(attempt).not.toBeNull();
    if (!attempt) throw new Error('TEST original capture must exist');
    expect(attempt.complete()).toBeNull();
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
    recordVerifiedCliProcessRelease(f.child, [f.identity]);
    const proof = attempt.complete();
    expect(proof).not.toBeNull();
    if (!proof) throw new Error('TEST original release must exist');
    expect(proof.target).toMatchObject({
      teamName: f.teamName,
      runId: f.run.runId,
      rootPid: f.identity.pid,
      sessionId: f.run.detectedSessionId,
    });
    expect(proof.process.rootStartIdentity).toBe(f.identity.startIdentity);
    expect(isCurrentLegacyNativeStopRelease(f.teamDir, structuredClone(proof), true)).toBe(false);
    f.publish(proof);
    expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toEqual(proof);
    return { attempt, proof };
  };

  it('qualifies empty subscriptions only after the original process release', () => {
    const f = fixture();
    materializeCurrentSoloConfig(f);
    changeLead(f, { subscriptions: [] });
    const before = readFileSync(join(f.teamDir, 'config.json'));
    completeOriginal(f);
    expect(readFileSync(join(f.teamDir, 'config.json'))).toEqual(before);
  });

  it('qualifies completed bootstrap only after the original process release', () => {
    const f = fixture();
    const config = materializeCurrentSoloConfig(f);
    expect(config).not.toHaveProperty('members.0.subscriptions');
    bootstrap(f);
    const names = ['config.json', 'bootstrap-state.json', 'bootstrap-journal.jsonl'];
    const before = names.map((name) => readFileSync(join(f.teamDir, name)));
    completeOriginal(f);
    expect(names.map((name) => readFileSync(join(f.teamDir, name)))).toEqual(before);
  });

  it('qualifies the original producer terminal event later than its supplied finishedAt', () => {
    const f = fixture(),
      data = bootstrap(f);
    // Runtime v0.0.161 setTerminal uses a new phase-entry timestamp while
    // retaining the caller's earlier finishedAt (original artifact 15316251228).
    data.state.phaseEnteredAt = 1795914746908;
    data.journal[8] = { ...data.journal[8], ts: 1795914746908 };
    data.save();
    completeOriginal(f);
  });

  it('qualifies combined ordinary CLI metadata only after the original process release', () => {
    const f = fixture();
    materializeCurrentSoloConfig(f);
    changeLead(f, { tmuxPaneId: '', subscriptions: [] });
    bootstrap(f);
    const names = ['config.json', 'bootstrap-state.json', 'bootstrap-journal.jsonl'];
    const before = names.map((name) => readFileSync(join(f.teamDir, name)));
    const { proof } = completeOriginal(f);
    expect(proof.census.nativeDigest).not.toBe(
      '3a92d6b165366406f7999a902f33f6469825c3ac2797a532f078d08c69c58865'
    );
    expect(names.map((name) => readFileSync(join(f.teamDir, name)))).toEqual(before);
  });

  it.each([
    { name: 'null', subscriptions: null },
    { name: 'empty text', subscriptions: '' },
    { name: 'text', subscriptions: 'TEST-subscription' },
    { name: 'object', subscriptions: {} },
    { name: 'number', subscriptions: 1 },
    { name: 'boolean', subscriptions: false },
    { name: 'nonempty member array', subscriptions: ['TEST-member'] },
    { name: 'nonempty null array', subscriptions: [null] },
  ])('refuses present subscriptions outside the exact empty array: $name', ({ subscriptions }) => {
    const f = fixture();
    changeLead(f, { subscriptions });
    expect(f.capture()).toBeNull();
  });

  it.each([
    { name: 'unknown state field', patch: { extra: true } },
    { name: 'hidden native session', patch: { sessionId: 'TEST-session' } },
    { name: 'unsupported state version', patch: { version: 2 } },
    { name: 'resume mode', patch: { mode: 'resume' } },
    { name: 'active bootstrap', patch: { phase: 'spawning_members' } },
    { name: 'unsubmitted task', patch: { realTaskSubmissionState: 'unknown' } },
    { name: 'nonempty member inventory', patch: { members: ['TEST-worker'] } },
    { name: 'non-array member inventory', patch: { members: {} } },
    { name: 'foreign Team', patch: { teamName: 'TEST-other-team' } },
    { name: 'foreign run', patch: { runId: 'TEST-other-run' } },
    { name: 'foreign owner PID', patch: { ownerPid: 44102 } },
    { name: 'text owner PID', patch: { ownerPid: '44101' } },
    { name: 'invalid request digest', patch: { requestHash: 'A'.repeat(64) } },
    { name: 'negative timestamp', patch: { startedAt: -1 } },
    { name: 'fractional timestamp', patch: { updatedAt: 1795914746922.5 } },
    { name: 'unsafe timestamp', patch: { updatedAt: Number.MAX_SAFE_INTEGER + 1 } },
    { name: 'text timestamp', patch: { startedAt: '1795914746781' } },
    { name: 'different owner start', patch: { ownerStartedAt: 1795914746780 } },
    { name: 'different phase time', patch: { phaseEnteredAt: 1795914746906 } },
    { name: 'phase time without matching journal event', patch: { phaseEnteredAt: 1795914746908 } },
    { name: 'update before terminal', patch: { updatedAt: 1795914746906 } },
    {
      name: 'failed terminal',
      patch: { terminal: { status: 'failed', finishedAt: 1795914746907 } },
    },
    {
      name: 'unknown terminal field',
      patch: { terminal: { status: 'completed', finishedAt: 1795914746907, pid: 44101 } },
    },
  ])('refuses completed bootstrap with $name', ({ patch }) => {
    const f = fixture(),
      data = bootstrap(f);
    Object.assign(data.state, patch);
    data.save();
    expect(f.capture()).toBeNull();
  });

  it.each([
    { name: 'foreign event run', index: 0, patch: { runId: 'TEST-foreign-run' } },
    { name: 'different initial time', index: 0, patch: { ts: 1795914746782 } },
    { name: 'decreasing event time', index: 1, patch: { ts: 1795914746780 } },
    { name: 'fractional event time', index: 1, patch: { ts: 1795914746787.5 } },
    { name: 'negative event time', index: 1, patch: { ts: -1 } },
    { name: 'foreign acquired PID', index: 3, patch: { ownerPid: 44102 } },
    { name: 'foreign released PID', index: 7, patch: { ownerPid: 44102 } },
    { name: 'hidden native event identity', index: 4, patch: { sessionId: 'TEST-session' } },
    { name: 'wrong terminal state', index: 8, patch: { status: 'failed' } },
    { name: 'different terminal time', index: 8, patch: { ts: 1795914746908 } },
    { name: 'changed preparation detail', index: 9, patch: { detail: 'TEST replacement task' } },
    { name: 'early submitted state', index: 9, patch: { state: 'submitted' } },
    { name: 'different final time', index: 10, patch: { ts: 1795914746923 } },
  ])('refuses the original bootstrap journal with $name', ({ index, patch }) => {
    const f = fixture(),
      data = bootstrap(f);
    data.journal[index] = { ...data.journal[index], ...patch };
    data.save();
    expect(f.capture()).toBeNull();
  });

  it.each([
    'missing state key',
    'missing event key',
    'missing event',
    'reordered events',
    'extra event',
  ])('refuses an incomplete or different bootstrap sequence: %s', (fault) => {
    const f = fixture(),
      data = bootstrap(f);
    if (fault === 'missing state key') delete data.state.requestHash;
    if (fault === 'missing event key') {
      const first = data.journal[0];
      if (!first) throw new Error('TEST original first event missing');
      delete first.runId;
    }
    if (fault === 'missing event') data.journal.splice(5, 1);
    if (fault === 'reordered events') data.journal.reverse();
    if (fault === 'extra event')
      data.journal.push({
        ts: 1795914746922,
        type: 'phase',
        runId: f.run.runId,
        phase: 'completed',
      });
    data.save();
    expect(f.capture()).toBeNull();
  });

  it.each(['bootstrap-state.json', 'bootstrap-journal.jsonl'])(
    'refuses a missing or malformed original bootstrap file: %s',
    (name) => {
      const f = fixture(),
        data = bootstrap(f),
        path = join(f.teamDir, name);
      const original = readFileSync(path);
      for (const replacement of [
        Buffer.from('[]'),
        Buffer.from('null'),
        Buffer.from('{'),
        Buffer.from([0xc3, 0x28]),
        Buffer.alloc(1024 * 1024 + 1, ' '),
      ]) {
        writeFileSync(path, replacement);
        expect(f.capture()).toBeNull();
        writeFileSync(path, original);
      }
      rmSync(path);
      expect(f.capture()).toBeNull();
      data.save();
      rmSync(path);
      mkdirSync(path);
      expect(f.capture()).toBeNull();
    }
  );

  it('refuses an extra blank journal record or truncated last event', () => {
    const f = fixture();
    bootstrap(f);
    const path = join(f.teamDir, 'bootstrap-journal.jsonl');
    const original = readFileSync(path, 'utf8');
    writeFileSync(path, original + '\n');
    expect(f.capture()).toBeNull();
    writeFileSync(path, original.trimEnd().slice(0, -1));
    expect(f.capture()).toBeNull();
  });

  it.each([
    { name: 'array', event: [] },
    { name: 'null', event: null },
    { name: 'number', event: 7 },
    { name: 'text', event: 'TEST-non-record' },
  ])('refuses a non-record journal event: $name', ({ event }) => {
    const f = fixture(),
      data = bootstrap(f);
    const journal: unknown[] = [...data.journal];
    journal[4] = event;
    writeFileSync(
      join(f.teamDir, 'bootstrap-journal.jsonl'),
      journal.map((value) => JSON.stringify(value)).join('\n') + '\n'
    );
    expect(f.capture()).toBeNull();
  });

  it.each(['bootstrap-state.json', 'bootstrap-journal.jsonl'])(
    'refuses a symlink for the exact original metadata file: %s',
    (name) => {
      const f = fixture();
      bootstrap(f);
      const path = join(f.teamDir, name),
        original = join(f.root, 'TEST-original-metadata');
      writeFileSync(original, readFileSync(path));
      rmSync(path);
      symlinkSync(original, path);
      expect(f.capture()).toBeNull();
    }
  );

  it('keeps unknown bootstrap artifacts outside the qualified pair', () => {
    const f = fixture();
    bootstrap(f);
    f.write('bootstrap-unknown.json', { runId: f.run.runId });
    expect(f.capture()).toBeNull();
  });

  it.each(['state value', 'journal value', 'state removed', 'journal removed', 'both removed'])(
    'invalidates published native proof when the complete original pair changes: %s',
    (change) => {
      const f = fixture(),
        data = bootstrap(f);
      const { proof } = completeOriginal(f);
      if (change === 'state value') {
        data.state.requestHash = 'f'.repeat(64);
        data.save();
      } else if (change === 'journal value') {
        data.journal[1] = { ...data.journal[1], ts: 1795914746788 };
        data.save();
      } else {
        if (change !== 'journal removed') rmSync(join(f.teamDir, 'bootstrap-state.json'));
        if (change !== 'state removed') rmSync(join(f.teamDir, 'bootstrap-journal.jsonl'));
      }
      expect(isCurrentLegacyNativeStopRelease(f.teamDir, proof, true)).toBe(false);
      expect(readLegacyNativeStopRelease(f.teamDir, f.teamName)).toBeNull();
    }
  );
});
