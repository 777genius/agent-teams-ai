import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { constants, runInNewContext } from 'node:vm';

import { stopTeamWithEvidence } from '../../scripts/e2e/gettok-native/teamStop.mts';
import { hostTeamSelectionKey } from '../../src/features/agent-backend/contracts/teamSelection.ts';
import type { DesktopFixture } from '../../scripts/e2e/gettok-native/support.mts';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

await test('actual native harness startup failure does not print private fixture or callback data', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gettok-harness-failure-'));
  try {
    const fixture = path.join(directory, 'private.json');
    const secret = 'SYNTHETIC_GETTOK_FAILURE_SENTINEL';
    await writeFile(
      fixture,
      `{"password":"${secret}","callback":"http://127.0.0.1/gettok/callback?code=${secret}&state=${secret}",BROKEN}`,
      { mode: 0o600 }
    );
    const result = spawnSync(process.execPath, ['scripts/e2e/gettok-native-desktop.mts'], {
      cwd: repository,
      env: { ...process.env, GETTOK_NATIVE_E2E_FIXTURE: fixture },
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 64 * 1024,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    const output = result.stdout + result.stderr;
    assert.match(output, /Native GetTok joined scenario setup or cleanup failed/);
    assert(!output.includes(secret));
    assert(!output.includes('gettok/callback?'));
    assert(!output.includes('SyntaxError'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function stopFixture(stop: (name: string) => Promise<void>) {
  const receipts: { name: string; value: unknown }[] = [];
  const imports: string[] = [];
  let legacyCalls = 0;
  let transferred: unknown;
  const desktop = {
    page: {
      evaluate: async (expression: string) => {
        const key = `native-stop-public-api-${randomUUID()}`;
        const globals = globalThis as unknown as Record<symbol, unknown>;
        globals[Symbol.for(key)] = { teams: { stop } };
        const hooks = registerHooks({
          resolve(specifier, context, nextResolve) {
            if (specifier !== '/api/index.ts') return nextResolve(specifier, context);
            imports.push(specifier);
            return {
              url: `data:text/javascript,${encodeURIComponent(`export const api = globalThis[Symbol.for(${JSON.stringify(key)})];`)}`,
              shortCircuit: true,
            };
          },
        });
        try {
          const result = await runInNewContext(
            expression,
            {
              window: {
                electronAPI: {
                  teams: {
                    stop: async () => {
                      legacyCalls++;
                      assert.fail('A captured Host Stop must not reach the legacy preload handler');
                    },
                  },
                },
              },
            },
            { importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER }
          );
          transferred = JSON.parse(JSON.stringify(result));
          return transferred;
        } finally {
          hooks.deregister();
          delete globals[Symbol.for(key)];
        }
      },
    },
    evidence: async (name: string, value: unknown) => {
      receipts.push({ name, value });
    },
  } as unknown as Pick<DesktopFixture, 'page' | 'evidence'>;
  return {
    desktop,
    receipts,
    imports,
    legacyCalls: () => legacyCalls,
    transferred: () => transferred,
  };
}

await test('native Stop uses the public Host-aware adapter with the exact captured selection', async () => {
  const original = hostTeamSelectionKey('original-host-owner');
  const calls: string[] = [];
  const fixture = stopFixture(async (selection) => {
    calls.push(selection);
  });
  await stopTeamWithEvidence(fixture.desktop, original, 'host-stop.json');
  assert.deepEqual(calls, [original]);
  assert.deepEqual(fixture.imports, ['/api/index.ts']);
  assert.equal(fixture.legacyCalls(), 0);
  assert.deepEqual(fixture.receipts, [{ name: 'host-stop.json', value: { acknowledged: true } }]);
});

await test('rejected Stop retains closed cause before CDP and still fails once', async () => {
  const secret = 'PRIVATE_STOP_SENTINEL';
  let calls = 0;
  const fixture = stopFixture(async (name) => {
    calls++;
    assert.equal(name, 'owned-native-team');
    throw new Error(
      'team_stop_unconfirmed:stop_failed:opencode_stop_status_unconfirmed,private_stop_value' +
        '\nOPENCODE_STOP_CAUSE_V1=' +
        JSON.stringify({
          phase: 'stop_result_validation',
          errno: 'EIO',
          reason: 'Invalid OpenCode Stop domain result; exact-target reconciliation required',
          sourceFrame: { source: 'OpenCodeRuntimeStopProtocol.ts', line: 42, column: 3 },
          message: secret,
          callback: `http://127.0.0.1/callback?code=${secret}`,
        })
    );
  });
  await assert.rejects(
    stopTeamWithEvidence(fixture.desktop, 'owned-native-team', 'native-stop-before-detach.json'),
    /Native team Stop was not acknowledged/
  );
  assert.equal(calls, 1);
  assert.deepEqual(fixture.receipts, [
    {
      name: 'native-stop-before-detach.json',
      value: {
        acknowledged: false,
        failureClass: 'renderer_stop_rejected',
        outcome: 'stop_failed',
        diagnosticCodes: ['opencode_stop_status_unconfirmed'],
        causalFailure: {
          phase: 'stop_result_validation',
          errno: 'EIO',
          reason: 'Invalid OpenCode Stop domain result; exact-target reconciliation required',
          sourceFrame: { source: 'OpenCodeRuntimeStopProtocol.ts', line: 42, column: 3 },
        },
      },
    },
  ]);
  for (const value of [fixture.transferred(), fixture.receipts]) {
    const serialized = JSON.stringify(value);
    assert(!serialized.includes(secret));
    assert(!serialized.includes('127.0.0.1'));
    assert(!serialized.includes('private_stop_value'));
  }
});

await test('a rejected native stopped outcome is not an acknowledged Stop', async () => {
  const fixture = stopFixture(async () => {
    throw new Error('team_stop_unconfirmed:stopped:team_process_exit_unconfirmed');
  });
  await assert.rejects(stopTeamWithEvidence(fixture.desktop, 'owned', 'stop.json'));
  assert.deepEqual(fixture.receipts[0].value, {
    acknowledged: false,
    failureClass: 'renderer_stop_rejected',
    outcome: 'stopped',
    diagnosticCodes: ['team_process_exit_unconfirmed'],
    causalFailure: null,
  });
});

await test('unknown Stop rejection and error getters remain private', async () => {
  let reads = 0;
  for (const error of [
    new Error('PRIVATE_STOP_PASSWORD callback?code=PRIVATE_STOP_PASSWORD'),
    Object.defineProperty({}, 'message', {
      get() {
        reads++;
        throw new Error('PRIVATE_STOP_GETTER');
      },
    }),
    'PRIVATE_STOP_THROWN_STRING',
  ]) {
    const fixture = stopFixture(async () => {
      throw error;
    });
    await assert.rejects(stopTeamWithEvidence(fixture.desktop, 'owned', 'stop.json'));
    assert.deepEqual(fixture.receipts[0].value, {
      acknowledged: false,
      failureClass: 'renderer_stop_rejected',
      outcome: 'unknown',
      diagnosticCodes: [],
      causalFailure: null,
    });
    assert(!JSON.stringify(fixture.transferred()).includes('PRIVATE_STOP'));
  }
  assert.equal(reads, 0);
});

await test('evaluation failure records a finite boundary without retry or raw error', async () => {
  let evaluations = 0;
  const fixture = stopFixture(async () => {
    assert.fail('An unconfirmed evaluation cannot acknowledge Stop');
  });
  fixture.desktop.page.evaluate = async () => {
    evaluations++;
    throw new Error('PRIVATE_CDP_ERROR http://127.0.0.1/callback?code=PRIVATE_CDP_ERROR');
  };
  await assert.rejects(stopTeamWithEvidence(fixture.desktop, 'owned', 'stop.json'));
  assert.equal(evaluations, 1);
  assert.deepEqual(fixture.receipts[0].value, {
    acknowledged: false,
    failureClass: 'evaluation_failed',
    outcome: 'unknown',
    diagnosticCodes: [],
    causalFailure: null,
  });
  assert(!JSON.stringify(fixture.receipts).includes('PRIVATE_CDP_ERROR'));
});

await test('acknowledged Stop remains one operation and evidence failure cannot pass', async () => {
  let calls = 0;
  const fixture = stopFixture(async () => {
    calls++;
  });
  await stopTeamWithEvidence(fixture.desktop, 'owned', 'stop.json');
  assert.equal(calls, 1);
  assert.deepEqual(fixture.receipts, [{ name: 'stop.json', value: { acknowledged: true } }]);
  fixture.desktop.evidence = async () => {
    throw new Error('evidence unavailable');
  };
  await assert.rejects(
    stopTeamWithEvidence(fixture.desktop, 'owned', 'stop.json'),
    /evidence unavailable/
  );
  assert.equal(calls, 2);
});
