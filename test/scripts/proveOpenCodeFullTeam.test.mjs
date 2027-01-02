import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { test } from 'node:test';

import {
  allocateSmokeOwnedRoot,
  assertOwnedSmokeEnvironment,
  preflightOpenCodeFullTeamEnvironment,
  runFullTeamSmoke,
  TEST_PROJECT_MARKER,
  TEST_PROJECT_MARKER_CONTENT,
  writeSmokeOwnership,
} from '../../scripts/prove-opencode-full-team.mjs';

import { runMixedTeamSmoke } from '../../scripts/prove-opencode-mixed-team.mjs';
import {
  admitGenuineFreeModel,
  assertGenuineFreeAdmissionFresh,
  GENUINE_FREE_CATALOG,
  GENUINE_FREE_MODEL,
  genuineFreeProjectConfig,
  preflightGenuineFreeNative,
  validateGenuineFreeCatalog,
} from '../../scripts/lib/opencode-full-free-admission.mjs';

const { AbortSignal, Response, URL, console, structuredClone } = globalThis;

// FULL V2 cases come from the pinned runtime's qualification records, never literals here.
const pinnedRecords = Object.entries(
  JSON.parse(fs.readFileSync(new URL('../../opencode-v2.lock.json', import.meta.url), 'utf8'))
    .opencodeV2.qualified
).filter(([key]) => /^(linux|darwin)-/.test(key));
const pinnedQualified = pinnedRecords.flatMap(([key, versions]) =>
  versions.map((version) => [...key.split('-'), version])
);
// A runtime released without V2 qualifies nothing; then a version in the pinned range stands in.
const pinnedV2 = JSON.parse(
  fs.readFileSync(new URL('../../opencode-v2.lock.json', import.meta.url), 'utf8')
).opencodeV2;
const [samplePlatform, sampleArch, sampleVersion] = pinnedQualified[0] ?? [
  'darwin',
  'arm64',
  pinnedV2.range.minimum,
];
// A version qualified on one FULL platform but not on another, when the pinned data has one.
const pinnedElsewhere = pinnedRecords.flatMap(([key, versions]) =>
  pinnedQualified
    .filter(
      ([platform, arch, version]) => `${platform}-${arch}` !== key && !versions.includes(version)
    )
    .map(([, , version]) => [...key.split('-'), version])
);

for (const prefix of ['opencode-full-team-', 'opencode-mixed-team-']) {
  test(
    `${prefix} allocates private canonical Darwin roots with room for tsx sockets`,
    { skip: process.platform === 'win32' },
    () => {
      const longTemp = '/private/var/folders/zz/abcdefghijklmnopqrstuvwxyz0123456789/T';
      const socketSuffix = 'tmpdir/tsx-501/12345.pipe';
      assert.ok(Buffer.byteLength(path.join(longTemp, `${prefix}XXXXXX`, socketSuffix)) >= 104);
      const roots = [];
      try {
        roots.push(allocateSmokeOwnedRoot(prefix, 'darwin', longTemp));
        roots.push(allocateSmokeOwnedRoot(prefix, 'darwin', longTemp));
        assert.notEqual(roots[0], roots[1]);
        for (const root of roots) {
          assert.equal(path.dirname(root), fs.realpathSync('/tmp'));
          assert.equal(root, fs.realpathSync(root));
          assert.ok(path.basename(root).startsWith(prefix));
          assert.ok(Buffer.byteLength(path.join(root, socketSuffix)) < 104);
          if (process.platform !== 'win32') assert.equal(fs.statSync(root).mode & 0o777, 0o700);
        }
      } finally {
        for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
      }
    }
  );

  test(`${prefix} keeps the usual temporary parent on other platforms`, () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'owned-root-TEST-'));
    try {
      for (const platform of ['linux', 'win32', 'freebsd']) {
        const root = allocateSmokeOwnedRoot(prefix, platform, parent);
        assert.equal(path.dirname(root), fs.realpathSync(parent));
        assert.equal(root, fs.realpathSync(root));
        assert.ok(path.basename(root).startsWith(prefix));
      }
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
    }
  });
}

function passingProof() {
  return {
    status: 'passed',
    cleanupConfirmed: true,
    model: 'selected/model',
    leadAssignedTask: {
      id: 'lead-created-task',
      createdBy: 'team-lead',
      owner: 'alice',
      completed: true,
      ownerCommentConfirmed: true,
    },
    peerSettlement: {
      settled: true,
      unavailable: false,
      checks: [0, 1, 2, 3].map((index) => ({
        messageId: `peer-${index}`,
        inboxRead: true,
        readCommitted: true,
      })),
    },
    finalStopConfirmed: true,
    initialStopConfirmed: true,
    independentAssertionsPassed: true,
    runId: 'initial-run',
    initialSessions: { alice: 'session-a', bob: 'session-b' },
    tasks: ['alice', 'bob'].map((owner) => ({
      owner,
      id: `initial-${owner}`,
      status: 'completed',
    })),
    toolProofs: ['alice', 'bob'].map((member) => ({
      member,
      executionConfirmed: true,
      taskCompletionConfirmed: true,
      peerResponseConfirmed: true,
    })),
    relaunch: {
      runId: 'relaunch-run',
      tasks: ['alice', 'bob'].map((owner) => ({
        owner,
        taskId: `relaunch-${owner}`,
        status: 'completed',
      })),
    },
  };
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'full-team-wrapper-TEST-'));
  const auth = path.join(root, 'auth.json');
  fs.writeFileSync(
    auth,
    JSON.stringify({
      selected: { type: 'api', key: 'synthetic-secret' },
      unrelated: { type: 'oauth', access: 'unrelated-synthetic-secret' },
    })
  );
  fs.writeFileSync(path.join(root, 'vitest.mjs'), '// synthetic entry; never executed');
  return {
    root,
    env: {
      OPENCODE_E2E: '1',
      OPENCODE_E2E_FULL_TEAM: '1',
      OPENCODE_E2E_MODEL: 'selected/model',
      CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH: process.execPath,
      CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: process.execPath,
      OPENCODE_E2E_TEST_AUTH_PATH: auth,
    },
  };
}
function cleanup(input) {
  if (!input) return;
  fs.rmSync(path.dirname(input.env.HOME), { recursive: true, force: true });
  fs.rmSync(input.env.OPENCODE_E2E_PROOF_DIRECTORY, { recursive: true, force: true });
}

async function withOwnedPreflight(check) {
  const { root, env } = fixture();
  let input;
  try {
    await runFullTeamSmoke({
      sourceEnv: env,
      vitestEntryPath: path.join(root, 'vitest.mjs'),
      log() {},
      preflight: async (value) => {
        input = value;
        await check(value);
        return { ok: false };
      },
      spawn: () => assert.fail('offline preflight test must not launch FULL'),
    });
  } finally {
    cleanup(input);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('FULL V2 preflight uses exact version and passive selected-provider inventory on Linux/macOS', async () => {
  await withOwnedPreflight(async (input) => {
    for (const [platform, arch, version] of pinnedQualified) {
      const calls = [];
      const result = await preflightOpenCodeFullTeamEnvironment(input, {
        platform,
        arch,
        legacyPreflight: () => assert.fail('V2 must never use native agent/serve or legacy health'),
        spawn: (command, args, options) => {
          calls.push({ command, args, options });
          assert.equal(options.env, input.env);
          assert.equal(options.cwd, input.projectPath);
          assert.equal(options.maxBuffer, 256_000);
          return {
            status: 0,
            stdout:
              calls.length === 1
                ? `opencode v${version}\n`
                : JSON.stringify({ models: { models: [{ modelId: 'selected/model' }] } }),
          };
        },
      });
      assert.deepEqual(result, { ok: true, generation: 'v2', version });
      assert.deepEqual(
        calls.map((call) => [call.command, call.args]),
        [
          [input.env.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH, ['--version']],
          [
            input.env.CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH,
            [
              'runtime',
              'providers',
              'models',
              '--runtime',
              'opencode',
              '--provider',
              'selected',
              '--project-path',
              input.projectPath,
              '--limit',
              '100',
              '--json',
            ],
          ],
        ]
      );
      assert.deepEqual(
        calls.map((call) => call.options.timeout),
        [20_000, 90_000]
      );
    }
    let calls = 0;
    assert.deepEqual(
      await preflightOpenCodeFullTeamEnvironment(input, {
        spawn: (_command, args) => {
          calls++;
          assert.deepEqual(args, ['--version']);
          return { status: 0, stdout: '1.19.0\r\n' };
        },
        legacyPreflight: (value) => {
          assert.equal(value, input);
          return { ok: true, legacy: true };
        },
      }),
      { ok: true, legacy: true }
    );
    assert.equal(calls, 1);
  });
});

test('FULL V2 preflight fails closed on unsupported versions and malformed or missing inventory', async () => {
  await withOwnedPreflight(async (input) => {
    const qualified = sampleVersion;
    // An in-range release without a qualification record is refused like an out-of-range one.
    for (const version of [
      '2.999.0\n',
      '3.0.0\n',
      `${qualified}-rc.1\n`,
      `${qualified}\n\n`,
      ` ${qualified}\n`,
      `${qualified} extra`,
      `0${qualified}\n`,
    ]) {
      let calls = 0;
      const result = await preflightOpenCodeFullTeamEnvironment(input, {
        platform: samplePlatform,
        arch: sampleArch,
        legacyPreflight: () => assert.fail('unsupported version cannot fall back'),
        spawn: () => {
          calls++;
          return { status: 0, stdout: version, stderr: 'synthetic-secret' };
        },
      });
      assert.equal(result.ok, false);
      assert.equal(calls, 1);
      assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
    }
    // Qualification binds to the platform: a version qualified elsewhere is refused here,
    // as is any qualified version on a platform FULL does not run on or has no record for.
    // Without any qualified version, every FULL platform refuses V2.
    const unqualifiedHere = pinnedQualified.length
      ? []
      : [
          ['darwin', 'arm64', sampleVersion],
          ['linux', 'x64', sampleVersion],
        ];
    for (const [platform, arch, version] of [
      ...pinnedElsewhere,
      ...unqualifiedHere,
      ['win32', 'x64', sampleVersion],
      ['linux', 'ia32', sampleVersion],
    ]) {
      let calls = 0;
      const result = await preflightOpenCodeFullTeamEnvironment(input, {
        platform,
        arch,
        legacyPreflight: () => assert.fail('unqualified version cannot fall back'),
        spawn: () => {
          calls++;
          return { status: 0, stdout: `${version}\n` };
        },
      });
      assert.deepEqual([result.ok, result.stage, calls], [false, 'generation-policy', 1]);
    }
    // Inventory checks need a version the pinned runtime qualifies.
    for (const catalog of pinnedQualified.length === 0
      ? []
      : [
          { status: 1, stderr: 'synthetic-secret' },
          { status: null, signal: 'SIGTERM' },
          { status: 0, error: new Error('synthetic-secret') },
          { status: 0, stdout: 'synthetic-secret' },
          { status: 0, stdout: 'null' },
          { status: 0, stdout: '{"models":[]}' },
          { status: 0, stdout: '{"models":{"models":[{"modelId":"other/model"}]}}' },
        ]) {
      let calls = 0;
      const [platform, arch, version] = pinnedQualified[0];
      const result = await preflightOpenCodeFullTeamEnvironment(input, {
        platform,
        arch,
        legacyPreflight: () => assert.fail('inventory failure cannot fall back'),
        spawn: () => (++calls === 1 ? { status: 0, stdout: version } : catalog),
      });
      assert.equal(result.ok, false);
      assert.equal(calls, 2);
      assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
    }
    await assert.rejects(
      preflightOpenCodeFullTeamEnvironment(
        { ...input, env: { ...input.env, HOME: '/foreign' } },
        {
          spawn: () => assert.fail('must validate ownership before any command'),
        }
      ),
      /wrapper-owned/
    );
    await assert.rejects(
      preflightOpenCodeFullTeamEnvironment(
        { ...input, projectPath: '/foreign' },
        {
          spawn: () => assert.fail('must reject foreign cwd before any command'),
        }
      ),
      /owned project/
    );
  });
});

test('isolates auth/home/config and retains cleanup-confirmed proof after success', async () => {
  const { root, env } = fixture();
  let input;
  try {
    const status = await runFullTeamSmoke({
      vitestEntryPath: path.join(root, 'vitest.mjs'),
      sourceEnv: {
        ...env,
        HOME: '/real-home',
        OPENCODE_CONFIG: '/real-config',
        ZAI_API_KEY: 'must-not-inherit',
      },
      log() {},
      preflight: async (value) => {
        input = value;
        assert.deepEqual(value.requiredModels, ['selected/model']);
        assert.equal(value.projectPath, fs.realpathSync(value.projectPath));
        assert.equal(value.env.OPENCODE_E2E_OWNED_PROJECT_PATH, value.projectPath);
        assert.ok(value.env.CLAUDE_MULTIMODEL_DATA_HOME.startsWith(path.dirname(value.env.HOME)));
        assert.notEqual(value.env.CLAUDE_MULTIMODEL_DATA_HOME, value.env.HOME);
        assert.equal(value.env.OPENCODE_CONFIG, undefined);
        assert.equal(value.env.ZAI_API_KEY, undefined);
        assert.notEqual(value.env.HOME, '/real-home');
        assert.deepEqual(
          JSON.parse(fs.readFileSync(path.join(value.env.XDG_DATA_HOME, 'opencode/auth.json'))),
          { selected: { type: 'api', key: 'synthetic-secret' } }
        );
        return { ok: true };
      },
      spawn: (_command, args, options) => {
        assert.equal(
          args.at(-1),
          'test/main/services/team/OpenCodeFullTeamCollaboration.live.test.ts'
        );
        assert.equal(
          path.basename(args[args.indexOf('--config') + 1]),
          'vitest.opencode-proof.config.ts'
        );
        assert.equal(options.env.OPENCODE_E2E_FULL_TEAM, '1');
        assert.equal(options.stdio, 'pipe');
        assert.equal(options.timeout, 40 * 60_000);
        fs.writeFileSync(
          path.join(options.env.OPENCODE_E2E_PROOF_DIRECTORY, 'proof.json'),
          JSON.stringify(passingProof())
        );
        return { status: 0 };
      },
    });
    assert.equal(status, 0);
    assert.equal(fs.existsSync(input.projectPath), false);
    assert.equal(fs.existsSync(input.env.HOME), false);
    assert.ok(fs.existsSync(path.join(input.env.OPENCODE_E2E_PROOF_DIRECTORY, 'proof.json')));
  } finally {
    cleanup(input);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function freeCatalog() {
  return {
    object: 'list',
    data: [
      {
        id: 'big-pickle',
        owned_by: 'opencode',
        type: 'chat',
        capabilities: { tools: { supported: true }, reasoning: { supported: true } },
        cost: { text: { input: { price: 0, cache: { read: 0, write: 0 } }, output: { price: 0 } } },
      },
    ],
  };
}

test('genuine-free admission rejects absent, paid and unrecognized raw price dimensions', () => {
  assert.deepEqual(validateGenuineFreeCatalog(freeCatalog()), freeCatalog().data[0].cost);
  for (const mutate of [
    (catalog) => {
      catalog.data = [];
    },
    (catalog) => {
      catalog.data.push(structuredClone(catalog.data[0]));
    },
    (catalog) => {
      catalog.data[0].owned_by = 'other';
    },
    (catalog) => {
      catalog.data[0].capabilities.tools.supported = false;
    },
    (catalog) => {
      delete catalog.data[0].cost;
    },
    (catalog) => {
      delete catalog.data[0].cost.text.input.cache;
    },
    (catalog) => {
      catalog.data[0].cost.text.input.price = 0.01;
    },
    (catalog) => {
      catalog.data[0].cost.text.output.price = 1;
    },
    (catalog) => {
      catalog.data[0].cost.text.input.cache.read = 1;
    },
    (catalog) => {
      catalog.data[0].cost.text.input.cache.write = 1;
    },
    (catalog) => {
      catalog.data[0].cost.text.output.price = '0';
    },
    (catalog) => {
      catalog.data[0].cost.reasoning = { price: 0 };
    },
    (catalog) => {
      catalog.data[0].cost.multipliers = [];
    },
    (catalog) => {
      catalog.data[0].cost.text.output.tiers = [{ price: 0 }];
    },
  ]) {
    const catalog = freeCatalog();
    mutate(catalog);
    assert.throws(() => validateGenuineFreeCatalog(catalog), /Genuine-free admission failed/);
  }
});

test('genuine-free requires native pinned ELF, exact inventory and effective model restrictions', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'free-native-TEST-'));
  const binary = path.join(root, 'synthetic-native');
  fs.writeFileSync(binary, Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
  const input = {
    projectPath: root,
    env: {
      OPENCODE_E2E_MODEL: GENUINE_FREE_MODEL,
      CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH: binary,
      XDG_DATA_HOME: root,
    },
  };
  const calls = [];
  const run = async (change = {}) =>
    preflightGenuineFreeNative(input, {
      spawn: (command, args, options) => {
        calls.push(args);
        assert.equal(command, binary);
        assert.equal(options.cwd, root);
        assert.equal(options.env, input.env);
        assert.equal(options.timeout, 90_000);
        return {
          status: 0,
          stdout:
            args[0] === '--version'
              ? (change.version ?? '1.18.31\n')
              : args[0] === 'models'
                ? (change.inventory ?? `${GENUINE_FREE_MODEL}\n`)
                : JSON.stringify(change.config ?? genuineFreeProjectConfig()),
        };
      },
    });
  try {
    const evidence = await run();
    assert.equal(evidence.model, GENUINE_FREE_MODEL);
    assert.equal(evidence.nativeVersion, '1.18.31');
    assert.match(evidence.binarySha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(calls, [
      ['--version'],
      ['models', 'opencode', '--refresh'],
      ['debug', 'config'],
    ]);
    for (const version of ['2.1.4\n', '1.18.32\n', '1.18.31\n\n', '1.18.31-rc.1\n'])
      await assert.rejects(run({ version }), /native-version/);
    await assert.rejects(
      run({ inventory: `${GENUINE_FREE_MODEL}\nopencode/paid-model\n` }),
      /native-inventory/
    );
    for (const mutate of [
      (config) => {
        config.model = 'opencode/paid-model';
      },
      (config) => {
        config.small_model = 'opencode/paid-model';
      },
      (config) => {
        config.provider.opencode.options = { apiKey: 'synthetic-must-be-rejected' };
      },
      (config) => {
        config.provider.opencode.whitelist.push('paid-model');
      },
      (config) => {
        config.enabled_providers.push('other');
      },
    ]) {
      const config = genuineFreeProjectConfig();
      mutate(config);
      await assert.rejects(run({ config }), /native-config/);
    }
    // The runtime refuses launch readiness when a project agent block changes its managed agents.
    assert.equal(Object.hasOwn(genuineFreeProjectConfig(), 'agent'), false);
    fs.mkdirSync(path.join(root, 'opencode'));
    fs.writeFileSync(path.join(root, 'opencode/auth.json'), '{}');
    await assert.rejects(run(), /auth-present/);
    fs.rmSync(path.join(root, 'opencode'), { recursive: true });
    fs.writeFileSync(binary, '#!/usr/bin/env node\n');
    await assert.rejects(run(), /native-elf/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('genuine-free public catalog request has no auth, no redirects and bounded fresh receipt', async () => {
  const evidence = {
    model: GENUINE_FREE_MODEL,
    nativeVersion: '1.18.31',
    binarySha256: 'synthetic-test-hash',
  };
  const request = async (url, options) => {
    assert.equal(url, GENUINE_FREE_CATALOG);
    assert.deepEqual(options.headers, { Accept: 'application/json', 'Cache-Control': 'no-cache' });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(JSON.stringify(freeCatalog()));
  };
  const receipt = await admitGenuineFreeModel(evidence, { fetch: request });
  assertGenuineFreeAdmissionFresh(receipt);
  assert.match(receipt.catalogSha256, /^[a-f0-9]{64}$/);
  assert.throws(
    () => assertGenuineFreeAdmissionFresh(receipt, Date.parse(receipt.spawnAdmissionExpiresAt)),
    /expired/
  );
  for (const response of [
    new Response('{}', { status: 403 }),
    new Response('not-json'),
    new Response('{}'),
    new Response('{}', { headers: { 'content-length': String(3 * 1024 * 1024) } }),
    new Response(' '.repeat(2 * 1024 * 1024 + 1)),
  ])
    await assert.rejects(admitGenuineFreeModel(evidence, { fetch: async () => response }));
  let now = 0;
  await assert.rejects(
    admitGenuineFreeModel(evidence, {
      fetch: request,
      now: () => {
        now += 60_001;
        return now;
      },
    }),
    /catalog-stale/
  );
});

test('free mode rejects auth, custom config and a different model before any credential access', async () => {
  const { root, env } = fixture();
  const freeEnv = {
    ...env,
    OPENCODE_E2E_AUTH_MODE: 'genuine-free',
    OPENCODE_E2E_MODEL: GENUINE_FREE_MODEL,
  };
  delete freeEnv.OPENCODE_E2E_TEST_AUTH_PATH;
  try {
    for (const override of [
      { OPENCODE_E2E_TEST_AUTH_PATH: '/must-not-read/auth.json' },
      { OPENCODE_E2E_TEST_PROJECT_CONFIG_PATH: '/must-not-read/config.json' },
      { OPENCODE_E2E_MODEL: 'opencode/paid-model' },
      { OPENCODE_E2E_AUTH_MODE: 'unknown-mode' },
    ])
      await assert.rejects(
        runFullTeamSmoke({
          sourceEnv: { ...freeEnv, ...override },
          vitestEntryPath: path.join(root, 'vitest.mjs'),
          log() {},
          freeNativePreflight: () => assert.fail('must not start native preflight'),
          preflight: () => assert.fail('must not start managed preflight'),
          spawn: () => assert.fail('must not submit inference'),
        })
      );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('free mode strips ambient auth and admits only after passive preflight; FULL cleanup gates remain', async () => {
  for (const complete of [true, false]) {
    const { root, env } = fixture();
    delete env.OPENCODE_E2E_TEST_AUTH_PATH;
    let input;
    const calls = [];
    try {
      const execution = runFullTeamSmoke({
        sourceEnv: {
          ...env,
          OPENCODE_E2E_AUTH_MODE: 'genuine-free',
          OPENCODE_E2E_MODEL: GENUINE_FREE_MODEL,
          HOME: '/must-not-use-home',
          OPENCODE_API_KEY: 'must-not-inherit',
          OPENAI_API_KEY: 'must-not-inherit',
          OPENCODE_CONFIG_CONTENT:
            '{"provider":{"opencode":{"options":{"apiKey":"must-not-inherit"}}}}',
        },
        vitestEntryPath: path.join(root, 'vitest.mjs'),
        log() {},
        freeNativePreflight: (value) => {
          input = value;
          calls.push('native');
          assertOwnedSmokeEnvironment(value.env, 'FULL');
          for (const key of [
            'OPENCODE_API_KEY',
            'OPENAI_API_KEY',
            'OPENCODE_CONFIG_CONTENT',
            'OPENCODE_E2E_AUTH_MODE',
          ])
            assert.equal(value.env[key], undefined);
          assert.equal(
            fs.existsSync(path.join(value.env.XDG_DATA_HOME, 'opencode/auth.json')),
            false
          );
          assert.deepEqual(
            JSON.parse(fs.readFileSync(path.join(value.projectPath, 'opencode.json'))),
            genuineFreeProjectConfig()
          );
          return { model: GENUINE_FREE_MODEL, nativeVersion: '1.18.31' };
        },
        preflight: () => {
          calls.push('managed');
          return { ok: true };
        },
        freePriceAdmission: async (evidence) => {
          calls.push('price');
          return admitGenuineFreeModel(evidence, {
            fetch: async () => new Response(JSON.stringify(freeCatalog())),
          });
        },
        spawn: (_command, _args, options) => {
          calls.push('inference');
          assert.deepEqual(calls, ['native', 'managed', 'price', 'inference']);
          assert.equal(options.timeout, 40 * 60_000);
          assert.ok(
            fs.existsSync(
              path.join(options.env.OPENCODE_E2E_PROOF_DIRECTORY, 'free-admission.json')
            )
          );
          const proof = { ...passingProof(), model: GENUINE_FREE_MODEL };
          if (!complete) proof.finalStopConfirmed = false;
          fs.writeFileSync(
            path.join(options.env.OPENCODE_E2E_PROOF_DIRECTORY, 'proof.json'),
            JSON.stringify(proof)
          );
          return { status: 0 };
        },
      });
      if (complete) assert.equal(await execution, 0);
      else await assert.rejects(execution, /complete cleanup-confirmed proof/);
      assert.equal(fs.existsSync(input.projectPath), !complete);
    } finally {
      cleanup(input);
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('a rejected or expired final free admission never submits inference or deletes owned state', async () => {
  for (const expired of [false, true]) {
    const { root, env } = fixture();
    delete env.OPENCODE_E2E_TEST_AUTH_PATH;
    let input;
    try {
      await assert.rejects(
        runFullTeamSmoke({
          sourceEnv: {
            ...env,
            OPENCODE_E2E_AUTH_MODE: 'genuine-free',
            OPENCODE_E2E_MODEL: GENUINE_FREE_MODEL,
          },
          vitestEntryPath: path.join(root, 'vitest.mjs'),
          log() {},
          freeNativePreflight: (value) => {
            input = value;
            return { model: GENUINE_FREE_MODEL };
          },
          preflight: () => ({ ok: true }),
          freePriceAdmission: () => {
            if (!expired) throw new Error('Price confirmation failed');
            return {
              mode: 'genuine-free',
              model: GENUINE_FREE_MODEL,
              admittedAt: new Date(0).toISOString(),
              spawnAdmissionExpiresAt: new Date(60_000).toISOString(),
            };
          },
          spawn: () => assert.fail('Unqualified price must never submit inference'),
        }),
        expired ? /admission-expired/ : /Price confirmation failed/
      );
      assert.ok(fs.existsSync(input.projectPath));
    } finally {
      cleanup(input);
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('fails missing explicit prerequisites before launching or reading source credentials', async () => {
  const { root, env } = fixture();
  try {
    for (const key of [
      'OPENCODE_E2E_MODEL',
      'CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH',
      'CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH',
      'OPENCODE_E2E_TEST_AUTH_PATH',
    ]) {
      await assert.rejects(
        runFullTeamSmoke({
          vitestEntryPath: path.join(root, 'vitest.mjs'),
          sourceEnv: { ...env, [key]: '' },
          preflight: () => assert.fail('must not launch'),
          spawn: () => assert.fail('must not launch'),
        })
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('does not count missing model or zero exit without proof as successful cleanup', async () => {
  const { root, env } = fixture();
  let input;
  try {
    const status = await runFullTeamSmoke({
      vitestEntryPath: path.join(root, 'vitest.mjs'),
      sourceEnv: env,
      log() {},
      preflight: async (value) => {
        input = value;
        return { ok: false, reason: 'synthetic-secret' };
      },
      spawn: () => assert.fail('missing model must not fall back'),
    });
    assert.equal(status, 1);
    assert.ok(fs.existsSync(input.projectPath));
    cleanup(input);
    await assert.rejects(
      runFullTeamSmoke({
        vitestEntryPath: path.join(root, 'vitest.mjs'),
        sourceEnv: env,
        log() {},
        preflight: async (value) => {
          input = value;
          return { ok: true };
        },
        spawn: () => ({ status: 0 }),
      })
    );
    assert.ok(fs.existsSync(input.projectPath));
  } finally {
    cleanup(input);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('requires both explicit opt-ins before any credential access or preflight', async () => {
  const { root, env } = fixture();
  try {
    for (const key of ['OPENCODE_E2E', 'OPENCODE_E2E_FULL_TEAM']) {
      for (const value of [undefined, '0', 'true']) {
        await assert.rejects(
          runFullTeamSmoke({
            vitestEntryPath: path.join(root, 'vitest.mjs'),
            sourceEnv: { ...env, [key]: value, OPENCODE_E2E_TEST_AUTH_PATH: '/must-not-read' },
            preflight: () => assert.fail('must not launch'),
            spawn: () => assert.fail('must not launch'),
          }),
          /opt-in required/
        );
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('direct live entry rejects unowned state, ambient credentials, changed roots and symlinks', async () => {
  const { root, env } = fixture();
  let input;
  try {
    assert.throws(
      () =>
        assertOwnedSmokeEnvironment(
          { ...env, OPENCODE_E2E_PROJECT_PATH: root, OPENCODE_E2E_OWNED_PROJECT_PATH: root },
          'FULL'
        ),
      /wrapper-owned/
    );
    await runFullTeamSmoke({
      vitestEntryPath: path.join(root, 'vitest.mjs'),
      sourceEnv: env,
      log() {},
      preflight: async (value) => {
        input = value;
        assert.doesNotThrow(() => assertOwnedSmokeEnvironment(value.env, 'FULL'));
        assert.throws(() => assertOwnedSmokeEnvironment(value.env, 'MIXED'));
        for (const change of [
          { HOME: root },
          { XDG_CONFIG_HOME: root },
          { CLAUDE_MULTIMODEL_DATA_HOME: root },
          { OPENCODE_CONFIG: 'synthetic-config' },
          { ZAI_API_KEY: 'synthetic-secret' },
          { NODE_OPTIONS: '--require=/must-not-load' },
          { CLAUDE_CONFIG_DIR: root },
          { OPENCODE_E2E_PROJECT_PATH: root, OPENCODE_E2E_OWNED_PROJECT_PATH: root },
        ])
          assert.throws(() => assertOwnedSmokeEnvironment({ ...value.env, ...change }, 'FULL'));
        fs.rmdirSync(value.env.HOME);
        fs.symlinkSync(root, value.env.HOME, 'junction');
        assert.throws(() => assertOwnedSmokeEnvironment(value.env, 'FULL'));
        fs.unlinkSync(value.env.HOME);
        fs.mkdirSync(value.env.HOME);
        return { ok: false };
      },
      spawn: () => assert.fail('no live process'),
    });
  } finally {
    cleanup(input);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('incomplete full proof cannot authorize state deletion', async () => {
  const { root, env } = fixture();
  let input;
  try {
    for (const mutate of [
      (proof) => {
        delete proof.finalStopConfirmed;
      },
      (proof) => {
        delete proof.leadAssignedTask;
      },
      (proof) => {
        proof.leadAssignedTask.createdBy = 'user';
      },
      (proof) => {
        delete proof.peerSettlement;
      },
      (proof) => {
        proof.peerSettlement.checks[0].readCommitted = false;
      },
      (proof) => {
        proof.peerSettlement.checks[1] = proof.peerSettlement.checks[0];
      },
      (proof) => {
        delete proof.independentAssertionsPassed;
      },
      (proof) => {
        proof.tasks[1] = proof.tasks[0];
      },
      (proof) => {
        proof.initialSessions.bob = proof.initialSessions.alice;
      },
      (proof) => {
        proof.relaunch.runId = proof.runId;
      },
      (proof) => {
        proof.toolProofs = [{}, {}];
      },
    ]) {
      await assert.rejects(
        runFullTeamSmoke({
          vitestEntryPath: path.join(root, 'vitest.mjs'),
          sourceEnv: env,
          log() {},
          preflight: async (value) => {
            input = value;
            return { ok: true };
          },
          spawn: (_command, _args, { env: runEnv }) => {
            const proof = passingProof();
            mutate(proof);
            fs.writeFileSync(
              path.join(runEnv.OPENCODE_E2E_PROOF_DIRECTORY, 'proof.json'),
              JSON.stringify(proof)
            );
            return { status: 0 };
          },
        }),
        /complete cleanup-confirmed proof/
      );
      assert.ok(fs.existsSync(input.env.HOME));
      cleanup(input);
    }
  } finally {
    cleanup(input);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('uncertain child effects are submitted once, redacted and retained for targeted cleanup', async () => {
  const { root, env } = fixture();
  let input;
  try {
    for (const result of [
      { status: null, signal: 'SIGTERM', stderr: 'synthetic-provider-secret' },
      { status: null, error: new Error('synthetic-provider-secret') },
    ]) {
      let spawns = 0,
        preflights = 0;
      const logs = [];
      const run = runFullTeamSmoke({
        vitestEntryPath: path.join(root, 'vitest.mjs'),
        sourceEnv: env,
        log(message) {
          logs.push(message);
        },
        preflight: async (value) => {
          input = value;
          preflights++;
          return { ok: true };
        },
        spawn: () => {
          spawns++;
          return result;
        },
      });
      if (result.error) await assert.rejects(run, /Live test process failed; inspect owned state/);
      else assert.equal(await run, 1);
      assert.equal(spawns, 1);
      assert.equal(preflights, 1);
      assert.equal(logs.join('\n').includes('synthetic-provider-secret'), false);
      assert.ok(fs.existsSync(input.env.HOME));
      cleanup(input);
    }
  } finally {
    cleanup(input);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

for (const kind of ['FULL', 'MIXED']) {
  test(`${kind} rejects hostile and malformed matching manifests independently of saved.env`, async () => {
    const { root, env } = fixture();
    const run = kind === 'FULL' ? runFullTeamSmoke : runMixedTeamSmoke;
    const sourceEnv =
      kind === 'FULL'
        ? env
        : {
            ...env,
            OPENCODE_E2E_MIXED_TEAM: '1',
            OPENCODE_E2E_ZAI_MODEL: 'zai/model',
            OPENCODE_E2E_SUPERGROK_MODEL: 'xai/model',
          };
    if (kind === 'MIXED')
      fs.writeFileSync(
        env.OPENCODE_E2E_TEST_AUTH_PATH,
        JSON.stringify({
          zai: { type: 'api', key: 'synthetic' },
          xai: { type: 'oauth', refresh: 'synthetic' },
        })
      );
    let input;
    try {
      await run({
        sourceEnv,
        vitestEntryPath: path.join(root, 'vitest.mjs'),
        log() {},
        preflight: async (value) => {
          input = value;
          const runEnv = value.env;
          const manifest = path.join(runEnv.OPENCODE_E2E_OWNED_ROOT, '.opencode-proof-owned.json');
          const original = fs.readFileSync(manifest, 'utf8');
          const save = (data) => fs.writeFileSync(manifest, JSON.stringify(data));
          const assertRejected = (candidate = runEnv) =>
            assert.throws(() => assertOwnedSmokeEnvironment(candidate, kind), {
              message: 'Live proof requires an intact wrapper-owned isolated environment',
            });
          for (const [key, injected] of Object.entries({
            OPENCODE_CONFIG: '/TEST/ambient-config',
            OPENCODE_CONFIG_CONTENT: '{"provider":{}}',
            OPENCODE_CONFIG_DIR: root,
            OPENCODE_E2E_TEST_AUTH_PATH: env.OPENCODE_E2E_TEST_AUTH_PATH,
            CLAUDE_CONFIG_DIR: root,
            CODEX_HOME: root,
            ZAI_API_KEY: 'synthetic-secret',
            OPENAI_API_KEY: 'synthetic-secret',
            AWS_PROFILE: 'synthetic',
            GOOGLE_APPLICATION_CREDENTIALS: root,
            NODE_OPTIONS: '--require=/TEST/no-load',
            NODE_PATH: root,
            LD_PRELOAD: '/TEST/no-load',
            HTTP_PROXY: 'http://TEST.invalid',
            AGENT_TEAMS_VITEST_TEMP_CLEANUP_DONE: '1',
            NoDefaultCurrentDirectoryInExePath: '1',
          })) {
            const candidate = { ...runEnv, [key]: injected };
            save({ version: 1, kind, env: candidate });
            assertRejected(candidate);
          }
          for (const bad of [
            null,
            [],
            {},
            { kind, env: runEnv },
            { version: 1, kind, env: null },
            { version: 1, kind, env: [] },
            { version: 1, kind, env: {} },
            { version: 1, kind, env: 'matching' },
            { version: 1, kind, env: { ...runEnv, HOME: 42 } },
          ]) {
            save(bad);
            assertRejected();
          }
          for (const key of [
            'CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH',
            'CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH',
            'OPENCODE_E2E_PROOF_DIRECTORY',
            kind === 'FULL' ? 'OPENCODE_E2E_MODEL' : 'OPENCODE_E2E_SUPERGROK_MODEL',
          ]) {
            const candidate = { ...runEnv };
            delete candidate[key];
            save({ version: 1, kind, env: candidate });
            assertRejected(candidate);
          }
          fs.writeFileSync(manifest, '{malformed');
          assertRejected();
          fs.writeFileSync(manifest, original);
          // Each shared-setup mutation fails on its own, including a matching changed manifest.
          assertRejected({ ...runEnv, HOME: root, USERPROFILE: root });
          save({ version: 1, kind, env: { ...runEnv, HOME: root, USERPROFILE: root } });
          assertRejected({ ...runEnv, HOME: root, USERPROFILE: root });
          fs.writeFileSync(manifest, original);
          assert.doesNotThrow(() =>
            assertOwnedSmokeEnvironment(
              {
                ...runEnv,
                NODE_ENV: 'test',
                VITEST: 'true',
                TEST: 'true',
                VITEST_MODE: 'RUN',
                VITEST_WORKER_ID: '1',
                VITEST_POOL_ID: '1',
              },
              kind
            )
          );
          assertRejected({ ...runEnv, VITEST_MODE: 'WATCH' });
          assert.doesNotThrow(() =>
            assertOwnedSmokeEnvironment(
              { ...runEnv, NoDefaultCurrentDirectoryInExePath: '1' },
              kind
            )
          );
          for (const value of ['0', '2', 'true', '', '1\n', '1\r', 1])
            assertRejected({ ...runEnv, NoDefaultCurrentDirectoryInExePath: value });
          assertRejected({ ...runEnv, TEST_UNKNOWN_NUMERIC_ENV: '1' });

          // Even matching env AND self-authored project metadata cannot authorize arbitrary layout.
          const external = fs.mkdtempSync(path.join(root, 'external-TEST-'));
          const projectMarker = '.opencode-proof-project.json';
          const externalStat = fs.lstatSync(external);
          fs.writeFileSync(
            path.join(external, projectMarker),
            JSON.stringify({
              version: 1,
              kind,
              root: runEnv.OPENCODE_E2E_OWNED_ROOT,
              project: external,
              dev: externalStat.dev,
              ino: externalStat.ino,
            }),
            { mode: 0o600 }
          );
          const candidate = {
            ...runEnv,
            OPENCODE_E2E_PROJECT_PATH: external,
            OPENCODE_E2E_OWNED_PROJECT_PATH: external,
          };
          save({ version: 1, kind, env: candidate });
          assertRejected(candidate);
          fs.writeFileSync(manifest, original);
          const ownershipPath = path.join(value.projectPath, projectMarker);
          const ownership = fs.readFileSync(ownershipPath, 'utf8');
          fs.unlinkSync(ownershipPath);
          assertRejected();
          fs.writeFileSync(ownershipPath, ownership, { mode: 0o600 });
          for (const change of [
            { root },
            { ino: -1 },
            { kind: 'invalid' },
            { project: external },
          ]) {
            fs.writeFileSync(
              ownershipPath,
              JSON.stringify({ ...JSON.parse(ownership), ...change })
            );
            assertRejected();
          }
          fs.writeFileSync(ownershipPath, ownership);
          assert.throws(() => writeSmokeOwnership(runEnv, kind), /fresh and empty/);
          assert.doesNotThrow(() => assertOwnedSmokeEnvironment(runEnv, kind));
          return { ok: false };
        },
        spawn: () => assert.fail('no live process'),
      });
    } finally {
      cleanup(input);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}

test('explicit TEST parent permits only its fresh owned child and survives successful cleanup', async () => {
  const { root, env } = fixture();
  const parent = fs.mkdtempSync(path.join(root, 'parent-TEST-'));
  const marker = path.join(parent, TEST_PROJECT_MARKER);
  fs.writeFileSync(marker, TEST_PROJECT_MARKER_CONTENT);
  const sentinel = path.join(parent, 'keep.txt');
  fs.writeFileSync(sentinel, 'TEST parent content');
  let input;
  try {
    assert.equal(
      await runFullTeamSmoke({
        sourceEnv: { ...env, OPENCODE_E2E_PROJECT_PATH: parent },
        vitestEntryPath: path.join(root, 'vitest.mjs'),
        log() {},
        preflight: async (value) => {
          input = value;
          assert.equal(path.dirname(value.projectPath), fs.realpathSync(parent));
          assert.notEqual(value.projectPath, parent);
          assert.deepEqual(fs.readdirSync(value.projectPath), ['.opencode-proof-project.json']);
          assert.doesNotThrow(() => assertOwnedSmokeEnvironment(value.env, 'FULL'));
          const manifest = path.join(
            value.env.OPENCODE_E2E_OWNED_ROOT,
            '.opencode-proof-owned.json'
          );
          const original = fs.readFileSync(manifest, 'utf8');
          const candidate = {
            ...value.env,
            OPENCODE_E2E_PROJECT_PATH: parent,
            OPENCODE_E2E_OWNED_PROJECT_PATH: parent,
          };
          fs.writeFileSync(manifest, JSON.stringify({ version: 1, kind: 'FULL', env: candidate }));
          assert.throws(() => assertOwnedSmokeEnvironment(candidate, 'FULL'), /wrapper-owned/);
          fs.writeFileSync(manifest, original);
          fs.unlinkSync(marker);
          assert.throws(() => assertOwnedSmokeEnvironment(value.env, 'FULL'), /wrapper-owned/);
          fs.writeFileSync(marker, 'incorrect TEST marker');
          assert.throws(() => assertOwnedSmokeEnvironment(value.env, 'FULL'), /wrapper-owned/);
          fs.writeFileSync(marker, TEST_PROJECT_MARKER_CONTENT);
          assert.doesNotThrow(() => assertOwnedSmokeEnvironment(value.env, 'FULL'));
          return { ok: true };
        },
        spawn: (_command, _args, { env: runEnv }) => {
          fs.writeFileSync(
            path.join(runEnv.OPENCODE_E2E_PROOF_DIRECTORY, 'proof.json'),
            JSON.stringify(passingProof())
          );
          return { status: 0 };
        },
      }),
      0
    );
    assert.equal(fs.existsSync(input.projectPath), false);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'TEST parent content');
    assert.equal(fs.readFileSync(marker, 'utf8'), TEST_PROJECT_MARKER_CONTENT);
  } finally {
    if (input) fs.rmSync(input.projectPath, { recursive: true, force: true });
    cleanup(input);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Opaque custody fixtures deliberately model no runtime authority or admission rules.
function custodySnapshot(target) {
  const stat = fs.lstatSync(target);
  return {
    mode: stat.mode,
    ino: stat.ino,
    dev: stat.dev,
    contents: stat.isDirectory()
      ? Object.fromEntries(
          fs
            .readdirSync(target)
            .sort()
            .map((name) => [name, custodySnapshot(path.join(target, name))])
        )
      : fs.readFileSync(target).toString('base64'),
  };
}

for (const raw of ['unchanged', 'unchanged-internal', 'rotated', 'missing', 'malformed', 'empty']) {
  for (const outcome of [
    'passed',
    'preflight-failed',
    'preflight-threw',
    'child-failed',
    'child-threw',
    'terminated',
    'missing-proof',
    'cleanup-missing',
    'stop-missing',
  ]) {
    test(`Full OAuth custody: ${raw}, ${outcome}`, async () => {
      const { root, env } = fixture();
      const store = JSON.parse(fs.readFileSync(env.OPENCODE_E2E_TEST_AUTH_PATH, 'utf8'));
      store.selected = { type: 'oauth', access: 'synthetic-C0', refresh: 'synthetic-refresh' };
      const original = JSON.stringify(store);
      fs.writeFileSync(env.OPENCODE_E2E_TEST_AUTH_PATH, original);
      fs.writeFileSync(path.join(root, TEST_PROJECT_MARKER), TEST_PROJECT_MARKER_CONTENT);
      if (raw !== 'unchanged-internal') env.OPENCODE_E2E_PROJECT_PATH = root;
      let input,
        before,
        projectBefore,
        spawns = 0;
      const logs = [];
      const stage = (value) => {
        input = value;
        const runEnv = value.env;
        for (const [key, name] of [
          ['XDG_DATA_HOME', 'sidecar'],
          ['XDG_STATE_HOME', 'receipt'],
          ['HOME', 'nativehistory'],
          ['CLAUDE_MULTIMODEL_DATA_HOME', 'fence'],
          ['CLAUDE_MULTIMODEL_CACHE_HOME', 'ledger'],
          ['TMPDIR', 'profiles'],
        ])
          fs.writeFileSync(path.join(runEnv[key], name), `opaque-synthetic-${name}\0`, {
            mode: 0o600,
          });
        fs.writeFileSync(path.join(value.projectPath, 'identity'), 'synthetic-project', {
          mode: 0o600,
        });
        const auth = path.join(runEnv.XDG_DATA_HOME, 'opencode/auth.json');
        if (raw === 'missing') fs.unlinkSync(auth);
        if (raw === 'malformed') fs.writeFileSync(auth, '{synthetic-invalid');
        if (raw === 'empty') fs.writeFileSync(auth, '{}');
        if (raw === 'rotated') {
          const selected = JSON.parse(fs.readFileSync(auth, 'utf8'));
          selected.selected.refresh = 'synthetic-rotated';
          fs.writeFileSync(auth, JSON.stringify(selected));
        }
        before = custodySnapshot(runEnv.OPENCODE_E2E_OWNED_ROOT);
        projectBefore = custodySnapshot(value.projectPath);
      };
      try {
        const run = runFullTeamSmoke({
          sourceEnv: env,
          vitestEntryPath: path.join(root, 'vitest.mjs'),
          log: (message) => logs.push(message),
          preflight: async (value) => {
            stage(value);
            if (outcome === 'preflight-threw') throw new Error('synthetic-preflight-error');
            return { ok: outcome !== 'preflight-failed' };
          },
          spawn: () => {
            spawns++;
            if (outcome === 'child-threw') throw new Error('synthetic-child-error');
            if (outcome !== 'missing-proof') {
              const proof = passingProof();
              if (outcome === 'cleanup-missing') delete proof.cleanupConfirmed;
              if (outcome === 'stop-missing') delete proof.finalStopConfirmed;
              fs.writeFileSync(
                path.join(input.env.OPENCODE_E2E_PROOF_DIRECTORY, 'proof.json'),
                JSON.stringify(proof)
              );
            }
            return {
              status: outcome === 'child-failed' ? 7 : outcome === 'terminated' ? null : 0,
              stderr: 'synthetic-provider-error',
            };
          },
        });
        if (
          [
            'preflight-threw',
            'child-threw',
            'missing-proof',
            'cleanup-missing',
            'stop-missing',
          ].includes(outcome)
        )
          await assert.rejects(run);
        else assert.equal(await run, outcome === 'passed' ? 0 : outcome === 'child-failed' ? 7 : 1);
        assert.equal(spawns, outcome.startsWith('preflight-') ? 0 : 1);
        assert.deepEqual(custodySnapshot(input.env.OPENCODE_E2E_OWNED_ROOT), before);
        assert.deepEqual(custodySnapshot(input.projectPath), projectBefore);
        if (process.platform !== 'win32') {
          assert.equal(before.mode & 0o777, 0o700);
          assert.equal(before.contents['.opencode-proof-owned.json'].mode & 0o777, 0o600);
          assert.equal(projectBefore.mode & 0o777, 0o700);
          assert.equal(projectBefore.contents['.opencode-proof-project.json'].mode & 0o777, 0o600);
        }
        assert.equal(fs.readFileSync(env.OPENCODE_E2E_TEST_AUTH_PATH, 'utf8'), original);
        assert.doesNotMatch(
          logs.join('\n'),
          /synthetic|handoff|exported|valid|reusable|Rotated selected auth/i
        );
        if (outcome === 'passed') {
          assert.ok(
            logs.some((line) =>
              line.includes(
                `owned OAuth state retained: ${input.env.OPENCODE_E2E_OWNED_ROOT}, project ${input.projectPath}`
              )
            )
          );
        } else assert.ok(logs.some((line) => line.startsWith('Smoke failed;')));
        assert.equal(
          fs.readFileSync(path.join(root, TEST_PROJECT_MARKER), 'utf8'),
          TEST_PROJECT_MARKER_CONTENT
        );
      } finally {
        if (input) fs.rmSync(input.projectPath, { recursive: true, force: true });
        cleanup(input);
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  }
}

test('stages a declared model config after ownership and before passive preflight', async () => {
  const { root, env } = fixture();
  const config = { provider: { selected: { models: { model: { name: 'Declared TEST model' } } } } };
  const configFile = path.join(root, 'model-config.json');
  fs.writeFileSync(configFile, JSON.stringify(config), { mode: 0o600 });
  let input;
  try {
    const status = await runFullTeamSmoke({
      vitestEntryPath: path.join(root, 'vitest.mjs'),
      sourceEnv: { ...env, OPENCODE_E2E_TEST_PROJECT_CONFIG_PATH: configFile },
      log() {},
      preflight: async (value) => {
        input = value;
        assertOwnedSmokeEnvironment(value.env, 'FULL');
        assert.deepEqual(
          JSON.parse(fs.readFileSync(path.join(value.projectPath, 'opencode.json'), 'utf8')),
          config
        );
        return { ok: false };
      },
      spawn() {
        throw new Error('No model or runner may start in this offline boundary test');
      },
    });
    assert.equal(status, 1);
    assert.ok(input, 'Passive preflight must be reached with the staged config');
  } finally {
    cleanup(input);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('FULL child failures expose only a closed captured location and preserve the original outcome', async () => {
  const secret = 'TEST_PRIVATE_CHILD',
    owner = 'OpenCodeFullTeamCollaboration.live.test.ts';
  const frame = { owner, line: 70, column: 6 };
  const vitest =
    'AssertionError: ' +
    secret +
    '\n ❯ ' +
    secret +
    '/test/main/services/team/' +
    owner +
    ':70:6\n';
  const native =
    'SyntaxError: ' +
    secret +
    '\n    at privateOwner (file:///TEST/' +
    secret +
    '/test/main/services/team/' +
    owner +
    ':70:6)\n';
  const unknown = { reportedClass: 'unknown', frame: null };
  const guard =
    'Error: Live proof requires an intact wrapper-owned isolated environment\n ❯ assertOwnedSmokeEnvironment scripts/prove-opencode-full-team.mjs:227:11\n';
  const observation = (
    stdout = 'non-string',
    stderr = 'scanned',
    observedMarker = 'none',
    additionalFrame = null,
    observedGuardStages = []
  ) => ({ streamScan: { stderr, stdout }, observedMarker, additionalFrame, observedGuardStages });
  const guardExpected = {
    reportedClass: 'environment-guard',
    frame: { owner: 'prove-opencode-full-team.mjs', line: 227, column: 11 },
    environmentGuardObservation: observation(),
  };
  const guardPrefix = 'TEST_FULL_ENVIRONMENT_GUARD ';
  const setupFrame = { owner: 'opencode-proof.setup.ts', line: 8, column: 7 };
  const setup =
    '\n    at privateOwner (file:///TEST/' + secret + '/test/opencode-proof.setup.ts:8:7)\n';
  const next = ' ❯ ' + secret + '/test/main/services/team/' + owner + ':70:6\n';
  const stages = [
    'opt-ins',
    'root-project-identity',
    'manifest',
    'isolated-paths',
    'saved-env-equality',
    'worker-bookkeeping',
    'worker-bookkeeping-unknown-key',
    'worker-bookkeeping-invalid-known-value',
  ];
  const cases = [
    {
      stderr: '\u001b[31m' + vitest + '\u001b[39m',
      expected: { reportedClass: 'assertion', frame },
    },
    { stdout: native, expected: { reportedClass: 'syntax', frame } },
    { stderr: guard, expected: { ...guardExpected, environmentGuardStage: 'unknown' } },
    ...stages.flatMap((stage) => [
      {
        stderr: guard + guardPrefix + stage + '\n',
        stdout: '',
        expected: {
          ...guardExpected,
          environmentGuardStage: stage,
          environmentGuardObservation: observation('scanned', 'scanned', 'single-valid', null, [
            stage,
          ]),
        },
      },
      {
        stderr: guard,
        stdout: '\u001b[31m  ' + guardPrefix + stage + '\u001b[0m\n',
        expected: {
          ...guardExpected,
          environmentGuardStage: stage,
          environmentGuardObservation: observation('scanned', 'scanned', 'single-valid', null, [
            stage,
          ]),
        },
      },
    ]),
    ...[
      [guardPrefix + secret, 'single-invalid', 'scanned', []],
      [
        guardPrefix + 'worker-bookkeeping\n' + guardPrefix + 'worker-bookkeeping',
        'multiple',
        'scanned',
        ['worker-bookkeeping'],
      ],
      [guardPrefix + 'opt-ins\nTEST_FULL_ENVIRONMENT_GUARD', 'multiple', 'scanned', ['opt-ins']],
      [
        'TEST_FULL_ENVIRONMENT_GUARD\n' + guardPrefix + 'opt-ins',
        'multiple',
        'scanned',
        ['opt-ins'],
      ],
      [
        guardPrefix + 'manifest\n' + guardPrefix + 'isolated-paths',
        'multiple',
        'scanned',
        ['manifest', 'isolated-paths'],
      ],
      [guardPrefix + 'opt-ins\n' + 'x'.repeat(65536), 'none', 'oversized', []],
      [
        {
          toString() {
            throw new Error(secret);
          },
        },
        'none',
        'non-string',
        [],
      ],
    ].map(([stdout, marker, scan, observedGuardStages]) => ({
      stderr: guard,
      stdout,
      expected: {
        ...guardExpected,
        environmentGuardStage: 'unknown',
        environmentGuardObservation: observation(
          scan,
          'scanned',
          marker,
          null,
          observedGuardStages
        ),
      },
    })),
    {
      stderr: guard + guardPrefix + 'opt-ins',
      stdout: guardPrefix + 'opt-ins',
      expected: {
        ...guardExpected,
        environmentGuardStage: 'unknown',
        environmentGuardObservation: observation('scanned', 'scanned', 'multiple', null, [
          'opt-ins',
        ]),
      },
    },
    {
      stderr: vitest,
      stdout: guardPrefix + 'opt-ins',
      expected: { reportedClass: 'assertion', frame },
    },
    ...[
      undefined,
      null,
      {
        toString() {
          throw new Error(secret);
        },
      },
      secret,
      native.replace('SyntaxError:', secret).replace(':70:6)', ':0:6)'),
      native.replace('SyntaxError:', secret).replace(':70:6)', ':70:100000)'),
      native.replace('SyntaxError:', secret).replace(owner, 'foreign.ts'),
      native.replace('SyntaxError:', secret).replace(':70:6)', ':70:6'),
      vitest.padEnd(65537),
      'é'.repeat(32769),
    ].map((stderr) => ({ stderr, expected: unknown })),
    { stderr: native.padEnd(65536), expected: { reportedClass: 'syntax', frame } },
    { stderr: vitest, throwMarker: true, expected: { reportedClass: 'assertion', frame } },
    { stderr: vitest, error: new Error(secret), expected: { reportedClass: 'assertion', frame } },
    { stderr: vitest, status: null, expected: { reportedClass: 'assertion', frame } },
    {
      stderr: guard + guardPrefix + 'opt-ins',
      stdout: 'x'.repeat(65536),
      expected: {
        ...guardExpected,
        environmentGuardStage: 'opt-ins',
        environmentGuardObservation: observation('scanned', 'scanned', 'single-valid', null, [
          'opt-ins',
        ]),
      },
    },
    {
      stderr: guard + guardPrefix + 'opt-ins',
      stdout: 'x'.repeat(65537),
      expected: {
        ...guardExpected,
        environmentGuardStage: 'unknown',
        environmentGuardObservation: observation('oversized', 'scanned', 'single-valid', null, [
          'opt-ins',
        ]),
      },
    },
    {
      stderr: 'x'.repeat(65537),
      stdout: guard + guardPrefix + 'manifest' + setup,
      expected: {
        ...guardExpected,
        environmentGuardStage: 'unknown',
        environmentGuardObservation: observation(
          'scanned',
          'oversized',
          'single-valid',
          setupFrame,
          ['manifest']
        ),
      },
    },
    {
      stderr: {
        toString() {
          throw new Error(secret);
        },
      },
      stdout: guard + guardPrefix + 'manifest',
      expected: {
        ...guardExpected,
        environmentGuardStage: 'unknown',
        environmentGuardObservation: observation('scanned', 'non-string', 'single-valid', null, [
          'manifest',
        ]),
      },
    },
    {
      stderr: guard + setup,
      stdout: '',
      expected: {
        ...guardExpected,
        environmentGuardStage: 'unknown',
        environmentGuardObservation: observation('scanned', 'scanned', 'none', setupFrame),
      },
    },
    {
      stderr: guard,
      stdout: setup,
      expected: {
        ...guardExpected,
        environmentGuardStage: 'unknown',
        environmentGuardObservation: observation('scanned', 'scanned', 'none', setupFrame),
      },
    },
    {
      stderr: setup,
      stdout: guard,
      expected: {
        ...guardExpected,
        frame: setupFrame,
        environmentGuardStage: 'unknown',
        environmentGuardObservation: observation('scanned', 'scanned', 'none', guardExpected.frame),
      },
    },
    {
      stderr:
        guard +
        guard +
        setup.replace('opencode-proof.setup.ts', 'foreign.ts') +
        setup.replace(':8:7)', ':0:7)') +
        setup.replace(':8:7)', ':8:100000)') +
        setup.replace(':8:7)', ':8:7') +
        setup +
        next,
      stdout: next,
      expected: {
        ...guardExpected,
        environmentGuardStage: 'unknown',
        environmentGuardObservation: observation('scanned', 'scanned', 'none', setupFrame),
      },
    },
    { stderr: vitest + setup, stdout: guard, expected: { reportedClass: 'assertion', frame } },
    { stderr: vitest, status: 0, expected: null },
  ];
  for (const entry of cases) {
    const { root, env } = fixture(),
      logs = [];
    let input,
      spawns = 0,
      preflights = 0;
    const status = Object.hasOwn(entry, 'status') ? entry.status : 7;
    try {
      const run = runFullTeamSmoke({
        sourceEnv: env,
        vitestEntryPath: path.join(root, 'vitest.mjs'),
        log(line) {
          logs.push(line);
          if (entry.throwMarker && line.startsWith('TEST_FULL_CHILD_FAILURE '))
            throw new Error(secret);
        },
        preflight: (value) => {
          input = value;
          preflights++;
          return { ok: true };
        },
        spawn: (_command, _args, options) => {
          spawns++;
          assert.equal(options.timeout, 40 * 60_000);
          assert.equal(options.maxBuffer, 8 * 1024 * 1024);
          if (status === 0)
            fs.writeFileSync(
              path.join(options.env.OPENCODE_E2E_PROOF_DIRECTORY, 'proof.json'),
              JSON.stringify(passingProof())
            );
          return { status, error: entry.error, stdout: entry.stdout, stderr: entry.stderr };
        },
      });
      if (entry.error)
        await assert.rejects(run, /^Error: Live test process failed; inspect owned state$/);
      else assert.equal(await run, status ?? 1);
      assert.equal(spawns, 1);
      assert.equal(preflights, 1);
      const markers = logs.filter((line) => line.startsWith('TEST_FULL_CHILD_FAILURE '));
      assert.equal(markers.length, entry.expected ? 1 : 0);
      if (entry.expected) {
        assert.deepEqual(JSON.parse(markers[0].slice('TEST_FULL_CHILD_FAILURE '.length)), {
          diagnosticOnly: true,
          ...entry.expected,
        });
        assert.ok(Buffer.byteLength(markers[0]) <= 1024);
        assert.ok(fs.existsSync(input.env.OPENCODE_E2E_OWNED_ROOT));
        for (const excluded of [secret, 'privateOwner', 'file://', '/test/'])
          assert.equal(markers[0].includes(excluded), false);
      }
    } finally {
      cleanup(input);
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('FULL child failures retain unique finite guard observations without a single-stage claim', async () => {
  const prefix = 'TEST_FULL_ENVIRONMENT_GUARD ',
    privateText = 'TEST_PRIVATE_GUARD_VALUE';
  const guard = 'Error: Live proof requires an intact wrapper-owned isolated environment\n';
  const stages = [
    'opt-ins',
    'root-project-identity',
    'manifest',
    'isolated-paths',
    'saved-env-equality',
    'worker-bookkeeping',
    'worker-bookkeeping-unknown-key',
    'worker-bookkeeping-invalid-known-value',
  ];
  const locations = ['OpenCodeFullTeamCollaboration.live.test.ts', 'openCodeMixedTeamHarness.ts']
    .map((owner) => ' ❯ ' + privateText + '/test/main/services/team/' + owner + ':999999:99999\n')
    .join('');
  const cases = [
    {
      stderr: guard + (prefix + 'worker-bookkeeping\n').repeat(2),
      stdout: '',
      expected: ['worker-bookkeeping'],
      marker: 'multiple',
      stderrScan: 'scanned',
    },
    {
      stderr:
        guard +
        locations +
        stages
          .map((stage) => prefix + stage + '\n')
          .join('')
          .repeat(128),
      stdout: prefix + 'opt-ins\n' + prefix + 'worker-bookkeeping',
      expected: stages,
      marker: 'multiple',
      stderrScan: 'scanned',
    },
    {
      stderr: guard + prefix + privateText + '\n' + prefix + 'opt-ins' + privateText,
      stdout: prefix + 'manifest\nTEST_FULL_ENVIRONMENT_GUARD',
      expected: ['manifest'],
      marker: 'multiple',
      stderrScan: 'scanned',
    },
    {
      stderr: (guard + prefix + 'worker-bookkeeping').padEnd(65537),
      stdout: guard + prefix + 'manifest',
      expected: ['manifest'],
      marker: 'single-valid',
      stderrScan: 'oversized',
    },
  ];
  for (const entry of cases) {
    const { root, env } = fixture(),
      logs = [];
    let input,
      spawns = 0;
    try {
      assert.equal(
        await runFullTeamSmoke({
          sourceEnv: env,
          vitestEntryPath: path.join(root, 'vitest.mjs'),
          log: (line) => logs.push(line),
          preflight: (value) => {
            input = value;
            return { ok: true };
          },
          spawn: () => {
            spawns++;
            return { status: 7, stdout: entry.stdout, stderr: entry.stderr };
          },
        }),
        7
      );
      assert.equal(spawns, 1);
      const markers = logs.filter((line) => line.startsWith('TEST_FULL_CHILD_FAILURE '));
      assert.equal(markers.length, 1);
      const receipt = JSON.parse(markers[0].slice('TEST_FULL_CHILD_FAILURE '.length));
      assert.equal(receipt.reportedClass, 'environment-guard');
      assert.equal(receipt.environmentGuardStage, 'unknown');
      assert.equal(receipt.environmentGuardObservation.observedMarker, entry.marker);
      assert.deepEqual(receipt.environmentGuardObservation.streamScan, {
        stderr: entry.stderrScan,
        stdout: 'scanned',
      });
      assert.deepEqual(receipt.environmentGuardObservation.observedGuardStages, entry.expected);
      assert.ok(Buffer.byteLength(markers[0], 'utf8') <= 1024);
      assert.equal(markers[0].includes(privateText), false);
      assert.ok(fs.existsSync(input.env.OPENCODE_E2E_OWNED_ROOT));
    } finally {
      cleanup(input);
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('FULL guard stages stay private and preserve refusal when diagnostic output throws', async () => {
  const { root, env } = fixture(),
    secret = 'TEST_PRIVATE_ENV_VALUE';
  let input;
  try {
    await runFullTeamSmoke({
      sourceEnv: env,
      vitestEntryPath: path.join(root, 'vitest.mjs'),
      log() {},
      preflight(value) {
        input = value;
        const owned = value.env,
          output = [],
          previousEnv = process.env,
          previousError = console.error;
        const manifest = path.join(owned.OPENCODE_E2E_OWNED_ROOT, '.opencode-proof-owned.json');
        const original = fs.readFileSync(manifest, 'utf8');
        let throwOutput = false;
        const refusal = {
          message: 'Live proof requires an intact wrapper-owned isolated environment',
        };
        const rejected = (candidate, stage, sinkFails = false, detail, site = 'unspecified') => {
          output.length = 0;
          throwOutput = sinkFails;
          try {
            process.env = candidate;
            assert.throws(() => assertOwnedSmokeEnvironment(process.env, 'FULL', site), refusal);
          } finally {
            process.env = previousEnv;
          }
          assert.deepEqual(output, [
            'TEST_FULL_ENVIRONMENT_GUARD ' + stage,
            ...(detail && !sinkFails ? ['TEST_FULL_WORKER_REJECTION ' + detail] : []),
          ]);
          assert(!output.join('\n').includes(secret));
          assert(!output.join('\n').includes('TEST_PRIVATE_KEY'));
        };
        try {
          console.error = (line) => {
            output.push(line);
            if (throwOutput) throw new Error(secret);
          };
          assert.throws(
            () => assertOwnedSmokeEnvironment({ ...owned, OPENCODE_E2E: '0' }, 'FULL'),
            refusal
          );
          assert.deepEqual(output, [], 'synthetic environment objects do not emit child markers');
          rejected({ ...owned, OPENCODE_E2E: '0' }, 'opt-ins');
          rejected({ ...owned, OPENCODE_E2E_OWNED_PROJECT_PATH: root }, 'root-project-identity');
          fs.writeFileSync(manifest, '{' + secret);
          rejected({ ...owned }, 'manifest');
          fs.writeFileSync(manifest, original);
          rejected({ ...owned, HOME: root }, 'isolated-paths');
          rejected({ ...owned, OPENCODE_E2E_MODEL: 'private/model' }, 'saved-env-equality');
          rejected(
            { ...owned, TEST_PRIVATE_KEY: secret },
            'worker-bookkeeping-unknown-key',
            false,
            'unspecified unknown-key other-string'
          );
          rejected(
            { ...owned, FORCE_TTY: 'true' },
            'worker-bookkeeping-invalid-known-value',
            false,
            'before-each FORCE_TTY boolean-word',
            'before-each'
          );
          rejected(
            { ...owned, FORCE_COLOR: '4' },
            'worker-bookkeeping-invalid-known-value',
            false,
            'setup FORCE_COLOR digits',
            'setup'
          );
          rejected(
            { ...owned, VITEST_MODE: '' },
            'worker-bookkeeping-invalid-known-value',
            false,
            'test-entry VITEST_MODE empty',
            'test-entry'
          );
          rejected(
            { ...owned, NODE_ENV: secret },
            'worker-bookkeeping-invalid-known-value',
            false,
            'unspecified NODE_ENV other-string',
            secret
          );
          rejected(
            { ...owned, SSR: {} },
            'worker-bookkeeping-invalid-known-value',
            false,
            'unspecified SSR non-string'
          );
          rejected({ ...owned, TEST_PRIVATE_KEY: secret }, 'worker-bookkeeping-unknown-key', true);
        } finally {
          process.env = previousEnv;
          console.error = previousError;
          fs.writeFileSync(manifest, original);
        }
        return { ok: false };
      },
      spawn: () => assert.fail('guard observation never starts a live child'),
    });
  } finally {
    cleanup(input);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('FULL worker refusal projection accepts only finite tuples and retains conflicting observations', async () => {
  const secret = 'TEST_PRIVATE_WORKER_VALUE',
    prefix = 'TEST_FULL_WORKER_REJECTION ';
  const guard = 'Error: Live proof requires an intact wrapper-owned isolated environment\n';
  const detail = { site: 'before-each', key: 'FORCE_TTY', valueShape: 'boolean-word' };
  const marker = prefix + 'before-each FORCE_TTY boolean-word\n';
  const cases = [
    { stderr: guard + marker, stdout: '', detail, conflicting: false },
    { stderr: guard + marker.repeat(128), stdout: marker, detail, conflicting: false },
    {
      stderr: guard + marker,
      stdout: prefix + 'test-entry unknown-key other-string',
      detail,
      conflicting: true,
    },
    {
      stderr: guard + prefix + 'setup unknown-key other-string',
      stdout: '',
      detail: { site: 'setup', key: 'unknown-key', valueShape: 'other-string' },
      conflicting: false,
    },
    {
      stderr:
        guard +
        prefix +
        'setup ' +
        secret +
        ' other-string\n' +
        prefix +
        secret +
        ' FORCE_TTY boolean-word\n' +
        prefix +
        'setup FORCE_TTY ' +
        secret +
        '\n' +
        prefix +
        'setup FORCE_TTY boolean-word ' +
        secret +
        '\n' +
        prefix +
        'setup  FORCE_TTY boolean-word',
      stdout: '',
    },
    { stderr: (guard + marker).padEnd(65537), stdout: guard },
    { stderr: guard, stdout: (marker + secret).padEnd(65537) },
    {
      stderr: guard,
      stdout: {
        toString() {
          throw new Error(secret);
        },
      },
    },
    { stderr: 'AssertionError: ' + secret + '\n' + marker, stdout: '' },
  ];
  for (const entry of cases) {
    const { root, env } = fixture(),
      logs = [];
    let input,
      spawns = 0;
    try {
      assert.equal(
        await runFullTeamSmoke({
          sourceEnv: env,
          vitestEntryPath: path.join(root, 'vitest.mjs'),
          log: (line) => logs.push(line),
          preflight: (value) => {
            input = value;
            return { ok: true };
          },
          spawn: (_command, _args, options) => {
            spawns++;
            assert.equal(options.timeout, 40 * 60_000);
            assert.equal(options.maxBuffer, 8 * 1024 * 1024);
            return { status: 7, stdout: entry.stdout, stderr: entry.stderr };
          },
        }),
        7
      );
      assert.equal(spawns, 1);
      const lines = logs.filter((line) => line.startsWith('TEST_FULL_CHILD_FAILURE '));
      assert.equal(lines.length, 1);
      const result = JSON.parse(lines[0].slice('TEST_FULL_CHILD_FAILURE '.length));
      assert.deepEqual(result.environmentGuardObservation?.workerRejection, entry.detail);
      assert.equal(
        result.environmentGuardObservation?.workerRejectionConflicting,
        entry.conflicting
      );
      assert.equal(lines[0].includes(secret), false);
      assert.ok(Buffer.byteLength(lines[0], 'utf8') <= 1024);
      assert.ok(fs.existsSync(input.env.OPENCODE_E2E_OWNED_ROOT));
    } finally {
      cleanup(input);
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});
