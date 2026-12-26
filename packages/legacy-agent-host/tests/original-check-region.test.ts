import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { TestContext } from 'node:test';

import { withFileLockSync } from '../dist/adapters/cross-team/fileLock.js';
import {
  noteOriginalWrite,
  verificationBarrier,
  verificationFence,
  verificationInterval,
  withVerificationFrame,
  withVerificationPass,
} from '../dist/adapters/fs/verificationPass.js';
import { withDisplayRead } from '../dist/composition/displayReadCache.js';
import {
  withOriginalCheckRegion,
  withPhysicalOriginalChecks,
} from '../dist/composition/originalCheckRegion.js';
import { prepareRetainedHostLauncher } from '../dist/composition/prepareRetainedHostLauncher.js';
import { installRuntimeTeamLaunchMetadata } from '../dist/composition/retainedRuntimeCapture.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';

/**
 * original-check-region.test.ts checks when a retained original guard can share
 * its successful result within one synchronous reviewed check, here a release read.
 * The fixture uses the production metadata installer and verification primitives,
 * with controlled guards that expose checks and refuse changes before any allocation
 * can be authorized.
 *
 * Cases exercise lock boundaries, nested regions and reentrant callbacks together
 * with write and failure epochs. They require physical checks outside the selected
 * Team fence and keep writer verification on every call. A final source allowance
 * restricts region creation to the reviewed checks that open one.
 */

type Install = Parameters<typeof installRuntimeTeamLaunchMetadata>;
type LauncherInput = Parameters<typeof prepareRetainedHostLauncher>[0];

/** A retained launch installed through the actual metadata path; its original guard is captured. */
function retainedLaunch(launchId = 'TEST-launch') {
  const counts = { originals: 0, writer: 0 };
  let failOriginals = false,
    failWriter = false,
    during: (() => unknown) | undefined;
  let guard: (() => void) | undefined;
  const team = {
    launchId,
    definition: { binding: { teamId: 'TEST-team' }, scope: { runId: 'TEST-run' } },
  } as unknown as Install[1];
  installRuntimeTeamLaunchMetadata(
    {
      retainedLaunches: new Map(),
      capturedTeams: new Map(),
      launches: new Map(),
      profile: { owner: { storageRoot: '/TEST-root' }, principalId: 'TEST-principal' },
      hostIncarnation: 'TEST-host',
      assertWriter() {
        counts.writer++;
        if (failWriter) throw new Error('TEST-writer');
      },
      inventory: {
        readObservations: () => [],
        assertOriginals(teamId: string, launch: string) {
          assert.equal(teamId, 'TEST-team');
          assert.equal(launch, launchId);
          counts.originals++;
          const work = during;
          during = undefined;
          const result = work?.();
          if (failOriginals) throw new Error('TEST-original');
          return result;
        },
      },
    } as unknown as Install[0],
    team,
    false,
    ((options: { assertOriginal(): void }) => {
      guard = options.assertOriginal;
      return {};
    }) as unknown as Install[3]
  );
  assert(guard, 'the launch factory received the original guard');
  const checked = guard;
  return {
    counts,
    guard: checked,
    /** One launch read: three loads inside its Team fence, each checked before and after. */
    read() {
      withVerificationFrame(() => {
        for (let index = 0; index < 6; index++) checked();
      });
    },
    failOriginals(value: boolean) {
      failOriginals = value;
    },
    failWriter(value: boolean) {
      failWriter = value;
    },
    /** Run `work` inside the next physical capture check. */
    during(work: () => unknown) {
      during = work;
    },
  };
}

/** A release proof whose guard calls all run inside the read's own Team fence. */
function proof(run: () => void): void {
  withOriginalCheckRegion(() => withVerificationFrame(run));
}

function lockRoot(t: TestContext): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-release-proof-region-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('one release proof read checks a retained launch once; every other check runs it', () => {
  const launch = retainedLaunch();
  launch.read();
  assert.equal(launch.counts.originals, 6, 'outside a release proof every load checks');
  launch.counts.originals = 0;
  withOriginalCheckRegion(() => launch.read());
  assert.equal(launch.counts.originals, 1, 'the loads of one release proof read share one check');
  assert.equal(launch.counts.writer, 12, 'the writer lease is checked on every call');
  withOriginalCheckRegion(() => launch.read());
  withOriginalCheckRegion(() => launch.read());
  assert.equal(launch.counts.originals, 3, 'every later release proof checks again');
  launch.guard();
  assert.equal(launch.counts.originals, 4, 'a verdict never outlives its region');
  const other = retainedLaunch('TEST-other-launch');
  proof(() => {
    launch.guard();
    other.guard();
    other.guard();
    launch.guard();
  });
  assert.equal(launch.counts.originals, 5);
  assert.equal(other.counts.originals, 1, 'another retained launch keeps its own verdict');
});

test('only calls inside the read own Team fence share, even while the caller holds the lock', (t) => {
  const root = lockRoot(t);
  const launch = retainedLaunch();
  // The caller already holds the Team lock and runs in its fence, as a roster save does: leaving
  // the read's nested fence moves no epoch.
  withFileLockSync(join(root, 'TEST-team'), () =>
    withVerificationFrame(() =>
      withOriginalCheckRegion(() => {
        launch.read();
        assert.equal(launch.counts.originals, 1, 'the loads inside the read fence share a check');
        launch.guard();
        launch.guard();
        assert.equal(launch.counts.originals, 3, 'a call after that fence, as in its projection');
        launch.read();
        assert.equal(launch.counts.originals, 4, 'a later fence never takes an earlier verdict');
      })
    )
  );
});

test('every effect, interval and failure inside a release proof forces a physical check', () => {
  const launch = retainedLaunch();
  const effects: [string, () => void][] = [
    ['an authority write', () => noteOriginalWrite()],
    ['a barrier write', () => verificationBarrier('write')],
    ['a Runtime session write', () => verificationBarrier('runtime-session')],
    ['an opaque check', () => verificationBarrier('opaque-check')],
    ['a bracket interval', () => verificationInterval()],
    [
      'a failure leaving a pass',
      () =>
        assert.throws(() =>
          withVerificationPass(() => {
            throw new Error('TEST-pass-failure');
          })
        ),
    ],
    [
      'a refused guard of another launch',
      () => {
        const other = retainedLaunch('TEST-refused-launch');
        other.failOriginals(true);
        assert.throws(() => other.guard(), /TEST-original/);
      },
    ],
  ];
  proof(() => {
    launch.guard();
    for (const [name, effect] of effects) {
      const before = launch.counts.originals;
      effect();
      launch.guard();
      assert.equal(launch.counts.originals, before + 1, `${name} invalidates the verdict`);
      launch.guard();
      assert.equal(launch.counts.originals, before + 1, `the check after ${name} is shared`);
    }
  });
});

test('a verdict never outlives the file lock hold it was computed under', (t) => {
  const root = lockRoot(t);
  const launch = retainedLaunch();
  proof(() => {
    withFileLockSync(join(root, 'TEST-team'), () => {
      launch.guard();
      launch.guard();
    });
    assert.equal(launch.counts.originals, 1, 'one lock hold shares the check');
    launch.guard();
    assert.equal(launch.counts.originals, 2, 'releasing the lock ends the verdict');
    withFileLockSync(join(root, 'TEST-team'), () => launch.guard());
    assert.equal(launch.counts.originals, 3, 'a new lock hold checks again');
    withFileLockSync(join(root, 'TEST-team'), () => {
      launch.guard();
      withFileLockSync(join(root, 'TEST-runtime'), () => undefined);
      launch.guard();
    });
    assert.equal(launch.counts.originals, 5, 'a nested lock between two calls ends the verdict');
    withFileLockSync(join(root, 'TEST-team'), () => {
      // A check that takes its own nested lock or fence is still one completed verdict.
      launch.during(() => {
        withFileLockSync(join(root, 'TEST-runtime'), () => undefined);
        verificationFence(() => undefined);
      });
      launch.guard();
      launch.guard();
    });
    assert.equal(launch.counts.originals, 6);
  });
});

test('a retained launch fence that writes its record checks the captures again after the write', (t) => {
  // TeamLaunchComposition opens one region per retained launch fence and its callback may write the
  // record: the actual Team store write must move the epoch, so the next load checks physically.
  const store = new TeamOwnerStore(lockRoot(t), 'TEST-team');
  const launch = retainedLaunch();
  withOriginalCheckRegion(() =>
    store.fenced(() => {
      launch.guard();
      launch.guard();
      assert.equal(launch.counts.originals, 1, 'loads of one fence body share one check');
      store.write('TEST-record.json', { ok: true });
      launch.guard();
      assert.equal(launch.counts.originals, 2, 'the load after a record write checks physically');
      launch.failOriginals(true);
      store.write('TEST-record.json', { ok: false });
      assert.throws(() => launch.guard(), /TEST-original/);
      assert.throws(() => launch.guard(), /TEST-original/, 'a refusal is never shared');
      assert.equal(launch.counts.originals, 4);
    })
  );
});

test('a refusal is never shared and the next call or proof checks physically again', () => {
  const launch = retainedLaunch();
  proof(() => {
    launch.failOriginals(true);
    assert.throws(() => launch.guard(), /TEST-original/, 'the first call of the proof refuses');
    launch.failOriginals(false);
    launch.guard();
    launch.guard();
  });
  assert.equal(launch.counts.originals, 2, 'the refusal was not shared, the success was');
  proof(() => {
    launch.guard();
    launch.failWriter(true);
    assert.throws(() => launch.guard(), /TEST-writer/, 'a lost writer lease refuses every call');
    launch.failWriter(false);
    launch.guard();
  });
  assert.equal(launch.counts.originals, 4, 'a refused writer also ends the verdict');
  assert.throws(
    () =>
      proof(() => {
        launch.guard();
        launch.failOriginals(true);
        noteOriginalWrite();
        launch.guard();
      }),
    /TEST-original/
  );
  launch.failOriginals(false);
  proof(() => launch.guard());
  assert.equal(launch.counts.originals, 7, 'the next proof checks again');
});

test('a check with an effect during its computation is never shared', () => {
  for (const effect of [
    () => noteOriginalWrite(),
    () => verificationBarrier('runtime-session'),
    () => verificationBarrier('opaque-check'),
  ]) {
    const launch = retainedLaunch();
    proof(() => {
      launch.during(effect);
      launch.guard();
      launch.guard();
      launch.guard();
    });
    assert.equal(launch.counts.originals, 2, 'only the check after the effect is shared');
  }
});

test('a guard call reentering its own check is checked physically and never shared', () => {
  const launch = retainedLaunch();
  proof(() => {
    launch.during(() => {
      launch.guard();
      launch.guard();
      // A region and fence opened inside the check never serve its own owner either.
      proof(() => {
        launch.guard();
        launch.guard();
      });
    });
    launch.guard();
    assert.equal(launch.counts.originals, 5, 'each reentrant call checks for itself');
    launch.guard();
    assert.equal(launch.counts.originals, 5, 'the completed outer check is shared afterwards');
  });
});

test('a release proof region inside a display read leaves sharing to that display read', () => {
  const launch = retainedLaunch();
  withDisplayRead(() => {
    launch.guard();
    withOriginalCheckRegion(() => launch.read());
    // A Runtime session write would end a region verdict, but not the display verdict.
    verificationBarrier('runtime-session');
    launch.guard();
  });
  assert.equal(launch.counts.originals, 1, 'only the display read verdict is shared there');
  assert.equal(launch.counts.writer, 8, 'the writer lease is checked on every call');
  proof(() => launch.read());
  assert.equal(launch.counts.originals, 2, 'the next proof checks for itself');
});

test('a display read inside a release proof shares only its own verdict, in both directions', () => {
  const launch = retainedLaunch();
  proof(() => {
    launch.guard();
    withDisplayRead(() => {
      launch.guard();
      // Ends the proof verdict, but not the display verdict of this display read.
      verificationBarrier('runtime-session');
      launch.guard();
    });
    assert.equal(launch.counts.originals, 2, 'the display read checks once for itself');
    assert.equal(launch.counts.writer, 3, 'the writer lease is checked on every call');
    launch.guard();
    assert.equal(launch.counts.originals, 3, 'nothing the display read shared reaches the proof');
    launch.guard();
    assert.equal(launch.counts.originals, 3, 'the proof shares its own new verdict');
  });
});

test('a nested region keeps its own verdicts and never ends the outer one', () => {
  const launch = retainedLaunch();
  proof(() => {
    launch.guard();
    proof(() => {
      launch.guard();
      launch.guard();
    });
    assert.equal(launch.counts.originals, 2, 'the inner region checks for itself once');
    launch.guard();
    launch.guard();
    assert.equal(launch.counts.originals, 2, 'leaving it keeps the outer verdict');
    // A proof can fail without any guard refusing, for example on its own record checks.
    assert.throws(
      () =>
        proof(() => {
          throw new Error('TEST-inner-proof');
        }),
      /TEST-inner-proof/
    );
    launch.guard();
    assert.equal(launch.counts.originals, 3, 'a failed inner proof ends the outer verdict');
  });
  launch.guard();
  assert.equal(launch.counts.originals, 4);
});

// The synchronous claim declares a physical scope, so a region opened by anything it calls, such
// as a step a prepared source retained, never shares there.
test('a physical scope checks every load, whatever region is open or opened inside it', () => {
  const launch = retainedLaunch();
  proof(() => {
    launch.guard();
    withPhysicalOriginalChecks(() => launch.read());
    assert.equal(launch.counts.originals, 7, 'a closing check inside a region checks every load');
    withPhysicalOriginalChecks(() => withOriginalCheckRegion(() => launch.read()));
    assert.equal(launch.counts.originals, 13, 'no region opens inside a physical scope');
    launch.read();
    assert.equal(launch.counts.originals, 13, 'leaving the scope restores the region and its verdict');
  });
  withPhysicalOriginalChecks(() => withDisplayRead(() => launch.read()));
  assert.equal(launch.counts.originals, 19, 'no display verdict serves a physical scope');
  assert.equal(launch.counts.writer, 25, 'the writer lease is checked on every call');
});

// The retained Windows launcher and its source run the member's preparation step, the launcher
// before qualify-launcher: each run checks every load, however the step shares elsewhere.
test('the retained Windows launcher preparation checks every load of each step it runs', async () => {
  const launch = retainedLaunch();
  const runs: number[] = [];
  const step = () => {
    const before = launch.counts.originals;
    withOriginalCheckRegion(() => launch.read());
    runs.push(launch.counts.originals - before);
  };
  step();
  assert.deepEqual(runs.splice(0), [1], 'the step alone shares one check per Team fence body');
  const handed: string[] = [];
  const confirmed = Promise.resolve({ confirmed: true as const });
  const origin = undefined;
  const prepared = await prepareRetainedHostLauncher({
    entry: {} as unknown as LauncherInput['entry'],
    source: {
      selection: undefined,
      assertCurrent() {},
      prepare(_identity: unknown, assertPreparing: () => void) {
        assertPreparing();
        handed.push('source');
        return { result: Promise.resolve({ assertCurrent() {}, readProcessOrigin: () => origin }), settlement: confirmed };
      },
    } as unknown as LauncherInput['source'],
    windowsLaunch: {
      prepareLauncher(options: { assertPreparing(): void }) {
        options.assertPreparing();
        handed.push('launcher');
        return { result: Promise.resolve({ assertProcessOrigin() {} }), settlement: confirmed, assertOriginal() {} };
      },
    } as unknown as LauncherInput['windowsLaunch'],
    captureIdentity: () => ({ value: {}, assertCurrent() {} }) as unknown as ReturnType<LauncherInput['captureIdentity']>,
    retainSettlement() {},
    assertCurrent() {},
    assertPreparationCurrent: step,
  });
  prepared.assertCurrent();
  assert.deepEqual(handed, ['source', 'launcher']);
  assert.deepEqual(runs, [6, 6, 6, 6, 6], 'every run of the step, handed on or not, checks every load');
});

test('a release proof region must complete synchronously', async () => {
  const launch = retainedLaunch();
  const runs: (() => unknown)[] = [
    () => Promise.resolve(),
    async () => launch.guard(),
    () => ({ then: () => undefined }),
  ];
  for (const run of runs)
    assert.throws(
      () => withOriginalCheckRegion(run),
      (error) => error instanceof TeamLaunchError && error.code === 'hold'
    );
  await null;
  launch.counts.originals = 0;
  launch.during(() => Promise.resolve());
  proof(() => {
    assert.throws(
      () => launch.guard(),
      (error) => error instanceof TeamLaunchError && error.code === 'hold',
      'an asynchronous capture check is refused'
    );
    launch.guard();
    launch.guard();
  });
  assert.equal(launch.counts.originals, 2, 'and never shared');
  launch.counts.originals = 0;
  launch.during(() => Promise.resolve());
  withDisplayRead(() => {
    assert.throws(
      () => launch.guard(),
      (error) => error instanceof TeamLaunchError && error.code === 'hold'
    );
    launch.guard();
    launch.guard();
  });
  assert.equal(launch.counts.originals, 2, 'only a completed display check is shared');
  launch.counts.originals = 0;
  launch.during(() => {
    launch.guard();
    return Promise.resolve();
  });
  withDisplayRead(() => {
    assert.throws(
      () => launch.guard(),
      (error) => error instanceof TeamLaunchError && error.code === 'hold'
    );
    launch.guard();
    launch.guard();
  });
  assert.equal(launch.counts.originals, 3, 'a reentrant success cannot survive the outer refusal');
});

// Original check memoization belongs to its three reviewed openers: each Team fence of a retained
// original launch, the release proof and the OpenCode preparation step. An additional caller or
// reexport would extend that authority boundary and must fail.
test('only the release proof, the preparation step and a retained launch fence open a region', () => {
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => ({
      file: file.split(sep).join('/'),
      text: readFileSync(join(root, file), 'utf8'),
    }));
  const importing = (name: string) =>
    files
      .filter(({ text }) =>
        new RegExp(`\\bimport\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`, 'u').test(text)
      )
      .map(({ file }) => file)
      .sort();
  assert.deepEqual(importing('withOriginalCheckRegion'), [
    'composition/TeamLaunchComposition.ts',
    'composition/prepareRuntimeOpenCodeMember.ts',
    'composition/runtimeControlAuthority.ts',
  ]);
  assert.deepEqual(importing('originalCheckGuard'), ['composition/retainedRuntimeCapture.ts']);
  assert.deepEqual(importing('withPhysicalOriginalChecks'), [
    'composition/createRuntimeLifecyclePorts.ts',
    'composition/prepareRetainedHostLauncher.ts',
    'composition/prepareRuntimeOpenCodeMember.ts',
  ]);
  // Every reference to the module is one of these named imports: no namespace import,
  // re-export, dynamic import() or require reaches it another way.
  const references = files.flatMap(({ file, text }) =>
    text
      .split('\n')
      .filter((line) => /originalCheckRegion(?:\.js)?['"`]/u.test(line))
      .map((line) => `${file}: ${line.trim()}`)
  );
  assert.deepEqual(references.sort(), [
    "composition/TeamLaunchComposition.ts: import { withOriginalCheckRegion } from './originalCheckRegion.js';",
    "composition/createRuntimeLifecyclePorts.ts: import { withPhysicalOriginalChecks } from './originalCheckRegion.js';",
    "composition/prepareRetainedHostLauncher.ts: import { withPhysicalOriginalChecks } from './originalCheckRegion.js';",
    "composition/prepareRuntimeOpenCodeMember.ts: import { withOriginalCheckRegion, withPhysicalOriginalChecks } from './originalCheckRegion.js';",
    "composition/retainedRuntimeCapture.ts: import { originalCheckGuard } from './originalCheckRegion.js';",
    "composition/runtimeControlAuthority.ts: import { withOriginalCheckRegion } from './originalCheckRegion.js';",
  ]);
  const reexports = files
    .filter(({ text }) =>
      /\bexport\s*\{[^}]*\b(?:withOriginalCheckRegion|withPhysicalOriginalChecks|originalCheckGuard)\b/u.test(
        text
      )
    )
    .map(({ file }) => file);
  assert.deepEqual(reexports, [], 'no module passes any of them on');
  const read = (name: string) => files.find(({ file }) => file === name)!.text;
  const releaseProof = read('composition/runtimeControlAuthority.ts');
  assert.deepEqual(releaseProof.match(/withOriginalCheckRegion\([^;]*;/gu), [
    'withOriginalCheckRegion(() => row.launch.assertControlOriginal());',
  ]);
  // Each fence of a retained original launch, and nothing else there, is one region.
  const launchPorts = read('composition/TeamLaunchComposition.ts');
  assert.equal(launchPorts.match(/\bwithOriginalCheckRegion\s*\(/gu)?.length, 1);
  assert.ok(launchPorts.includes('? withOriginalCheckRegion(() => authorizedRead(callback))'));
  // Only the retained original reopen builds those ports (createNamespace false).
  assert.deepEqual(launchPorts.match(/\bcapturedLaunchPorts\(options, (?:true|false)\)/gu)?.sort(), [
    'capturedLaunchPorts(options, false)',
    'capturedLaunchPorts(options, true)',
  ]);
  assert.match(launchPorts, /export function reopenCapturedTeamLaunch\([^]*?capturedLaunchPorts\(options, false\)/u);
  // The OpenCode preparation step opens it once, around its whole synchronous check; the same
  // check for a non-OpenCode member runs physically.
  const preparation = read('composition/prepareRuntimeOpenCodeMember.ts');
  assert.equal(preparation.match(/\bwithOriginalCheckRegion\s*\(/gu)?.length, 1);
  assert.match(
    preparation,
    // A physical step (entry, after an own write, in closing checks: ownerBoundaryCheck.ts).
    /const shared = originalProfile\.provider === 'opencode';\n\s*const assertPreparationStep = \(\) => \{\n\s*const finishTiming = timing\?\.beginAuthority\(\);\n\s*try \{\n(?:\s*\/\/.*\n)*\s*return withVerificationPass\(\(\) =>\n\s*shared\n\s*\? withOriginalCheckRegion\(checkPreparation\)\n\s*: withPhysicalOriginalChecks\(checkPreparation\)\n/u
  );
  // The step reaches the Windows launcher and its source only through prepareRetainedHostLauncher,
  // which runs it physically (the retained Windows launcher preparation test above).
  assert.doesNotMatch(preparation, /\.prepareLauncher\(|\bsourceOriginal\.prepare\(/u);
  // The opening of a prepared member, its claim and the synchronous start of its allocation run in
  // a physical scope, and so do both returned closing checks and allocations.
  assert.match(
    read('composition/createRuntimeLifecyclePorts.ts'),
    /return withPhysicalOriginalChecks\(\(\) =>\n\s*RuntimeSessionPreparation\.prototype\.open\.call\(/u
  );
  assert.equal(preparation.match(/\bassertCurrent: \(\) =>\s*withPhysicalOriginalChecks\(/gu)?.length, 2);
  assert.equal(
    preparation.match(/\bopen: \(next: OpenConfig, assertAllocation\?: \(\) => void\) =>\s*withPhysicalOriginalChecks\(/gu)?.length,
    2
  );
  assert.equal(
    read('composition/retainedRuntimeCapture.ts').match(/\boriginalCheckGuard\s*\(/gu)?.length,
    1,
    'only the retained launch original guard uses it'
  );
  assert.doesNotMatch(
    read('team-launch/TeamLaunchOwner.ts'),
    /releaseProof|originalCheck/u,
    'the generic launch fence never opens one'
  );
});
