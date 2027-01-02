#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  openCodeV2ContractQualifies,
  readOpenCodeV2Contract,
} from '../src/features/opencode-compatibility/core/domain/openCodeV2Contract.ts';
import { resolveLiveSmokeOrchestratorCliPath } from './lib/live-smoke-runtime.mjs';
import { preflightOpenCodeLiveEnvironment } from './lib/opencode-live-preflight.mjs';
import {
  admitGenuineFreeModel,
  assertGenuineFreeAdmissionFresh,
  GENUINE_FREE_MODEL,
  genuineFreeProjectConfig,
  preflightGenuineFreeNative,
} from './lib/opencode-full-free-admission.mjs';

// An explicit project must contain this exact opt-in; a name containing "test" is insufficient.
export const TEST_PROJECT_MARKER = '.opencode-full-team-test-only';
export const TEST_PROJECT_MARKER_CONTENT = 'opencode-full-team-test-only-v1';
export const ISOLATED_PATH_KEYS = [
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
  'XDG_CACHE_HOME',
  'CLAUDE_MULTIMODEL_DATA_HOME',
  'CLAUDE_MULTIMODEL_CACHE_HOME',
  'TMP',
  'TEMP',
  'TMPDIR',
];
const OWNERSHIP_FILE = '.opencode-proof-owned.json';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// V2 versions follow the pinned engine contract (opencode-v2.lock.json opencodeV2): FULL runs
// only a version the engine qualified for team launch on this platform.
function qualifiedPinnedOpenCodeV2Version(version, platformKey) {
  const contract = readOpenCodeV2Contract(
    JSON.parse(fs.readFileSync(path.join(repoRoot, 'opencode-v2.lock.json'), 'utf8')).opencodeV2
  );
  return contract !== null && openCodeV2ContractQualifies(contract, [platformKey], version);
}

/** Passive generation/model qualification. FULL still proves actual readiness,
 * work and original-run stop through the production bridge below. */
export async function preflightOpenCodeFullTeamEnvironment(
  input,
  {
    spawn = spawnSync,
    legacyPreflight = preflightOpenCodeLiveEnvironment,
    platform = process.platform,
    arch = process.arch,
  } = {}
) {
  assertOwnedSmokeEnvironment(input.env, 'FULL');
  if (input.projectPath !== input.env.OPENCODE_E2E_PROJECT_PATH)
    throw new Error('FULL preflight requires its owned project');
  const unavailable = (stage) => ({
    ok: false,
    reason: 'Selected OpenCode generation or model inventory unavailable',
    stage,
  });
  const run = (command, args, timeout) =>
    spawn(command, args, {
      cwd: input.projectPath,
      env: input.env,
      encoding: 'utf8',
      timeout,
      maxBuffer: 256_000,
    });
  const measured = run(input.env.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH, ['--version'], 20_000);
  if (measured.error || measured.signal || measured.status !== 0)
    return unavailable('version-command');
  const version =
    /^(?:opencode v)?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?:\r?\n)?$/.exec(
      measured.stdout
    );
  if (!version || version[0] !== measured.stdout) return unavailable('version-output');
  if (version[1].startsWith('1.')) return legacyPreflight(input);
  if (
    !['linux', 'darwin'].includes(platform) ||
    !qualifiedPinnedOpenCodeV2Version(version[1], `${platform}-${arch}`)
  )
    return unavailable('generation-policy');
  if (
    !Array.isArray(input.requiredModels) ||
    input.requiredModels.length !== 1 ||
    input.requiredModels[0] !== input.env.OPENCODE_E2E_MODEL ||
    !/^[^\s/]+\/[^\s]+$/.test(input.requiredModels[0])
  )
    return unavailable('required-models');
  const model = input.requiredModels[0],
    provider = model.slice(0, model.indexOf('/'));
  const cli = input.env.CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH;
  const catalog = run(
    cli,
    [
      'runtime',
      'providers',
      'models',
      '--runtime',
      'opencode',
      '--provider',
      provider,
      '--project-path',
      input.projectPath,
      '--limit',
      '100',
      '--json',
    ],
    // A first catalog against cold owned bun caches plus antivirus scanning can
    // take close to three minutes; only a hung CLI may fail this stage.
    path.basename(cli) === 'cli-source' ? 360_000 : 90_000
  );
  if (catalog.error || catalog.signal || catalog.status !== 0)
    return unavailable('catalog-command');
  try {
    const payload = JSON.parse(catalog.stdout);
    if (!isRecord(payload) || !isRecord(payload.models) || !Array.isArray(payload.models.models))
      return unavailable('catalog-shape');
    if (!payload.models.models.some((row) => isRecord(row) && row.modelId === model))
      return unavailable('catalog-selection');
  } catch {
    return unavailable('catalog-json');
  }
  // Inventory is passive, not bootstrap or native retirement evidence. V2 has
  // no V1 agent-list/serve/legacy-health preflight or global host cleanup claim.
  return { ok: true, generation: 'v2', version: version[1] };
}

export function allocateSmokeOwnedRoot(
  prefix,
  platform = process.platform,
  tempDirectory = os.tmpdir()
) {
  // macOS's per-user tmpdir is too long for nested tsx Unix socket paths.
  const parent = platform === 'darwin' ? '/tmp' : tempDirectory;
  return fs.realpathSync(fs.mkdtempSync(path.join(parent, prefix)));
}

// These keys are owned by the wrappers, never authorized by manifest contents.
const OPTIONAL_ENV_KEYS = [
  'PATH',
  'Path',
  'SystemRoot',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  'LANG',
  'LC_ALL',
  'CLAUDE_DEV_RUNTIME_ROOT',
];
const BASE_ENV_KEYS = [
  ...ISOLATED_PATH_KEYS,
  ...OPTIONAL_ENV_KEYS,
  'CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH',
  'CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH',
  'OPENCODE_E2E_OWNED_ROOT',
  'OPENCODE_E2E',
  'OPENCODE_E2E_PROJECT_PATH',
  'OPENCODE_E2E_OWNED_PROJECT_PATH',
  'OPENCODE_E2E_PROOF_DIRECTORY',
  'OPENCODE_DISABLE_AUTOUPDATE',
];
// Vitest bookkeeping is allowed only at the worker boundary, not in saved.env.
const VITEST_ENV_VALUES = {
  NODE_ENV: /^test$/,
  VITEST: /^true$/,
  TEST: /^true$/,
  FORCE_COLOR: /^[0123]$/,
  FORCE_TTY: /^(?:|1)$/,
  NO_COLOR: /^1$/,
  VITEST_MODE: /^RUN$/,
  VITEST_WORKER_ID: /^\d+$/,
  VITEST_POOL_ID: /^\d+$/,
  TINYPOOL_WORKER_ID: /^\d+$/,
  // Pinned Claude SDK 0.3.305 sets this literal while the Host schema export loads.
  NoDefaultCurrentDirectoryInExePath: /^1$(?![\s\S])/,
  // Vite supplies these constants inside the Node test worker.
  PROD: /^(?:|false)$/,
  DEV: /^(?:1|true)$/,
  BASE_URL: /^\/$/,
  MODE: /^test$/,
  SSR: /^(?:1|true)$/,
  // CoreFoundation adds this encoding marker when the child starts on macOS.
  __CF_USER_TEXT_ENCODING: /^(?:0x[\da-f]+:){2}0x[\da-f]+$/i,
};
const PROOF_GUARD_SITES = ['unspecified', 'setup', 'before-each', 'test-entry'];
const WORKER_VALUE_SHAPES = ['empty', 'boolean-word', 'digits', 'other-string', 'non-string'];
const PROJECT_OWNERSHIP_FILE = '.opencode-proof-project.json';

function allowedEnvKeys(kind) {
  if (kind !== 'FULL' && kind !== 'MIXED') throw new Error();
  return new Set([
    ...BASE_ENV_KEYS,
    ...(kind === 'FULL'
      ? ['OPENCODE_E2E_FULL_TEAM', 'OPENCODE_E2E_MODEL']
      : ['OPENCODE_E2E_MIXED_TEAM', 'OPENCODE_E2E_ZAI_MODEL', 'OPENCODE_E2E_SUPERGROK_MODEL']),
  ]);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertPrivatePath(target, directory) {
  const stat = fs.lstatSync(target);
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error();
  if (fs.realpathSync(target) !== target) throw new Error();
  if (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0))
    throw new Error();
  return stat;
}

function assertProjectLayout(root, project, kind) {
  if (
    !root ||
    !path.isAbsolute(root) ||
    !new RegExp(`^opencode-${kind.toLowerCase()}-team-[a-zA-Z0-9]{6}$`).test(path.basename(root))
  )
    throw new Error();
  assertPrivatePath(root, true);
  if (!project || !path.isAbsolute(project) || project === fs.realpathSync(repoRoot))
    throw new Error();
  assertPrivatePath(project, true);
  if (project === path.join(root, 'project')) return;
  // FULL alone supports an explicit marked TEST parent. Never accept the parent itself.
  if (kind !== 'FULL' || !/^opencode-full-team-[a-zA-Z0-9]{6}$/.test(path.basename(project)))
    throw new Error();
  const parentMarker = path.join(path.dirname(project), TEST_PROJECT_MARKER);
  if (
    !fs.lstatSync(parentMarker).isFile() ||
    fs.readFileSync(parentMarker, 'utf8').trim() !== TEST_PROJECT_MARKER_CONTENT
  )
    throw new Error();
}

export function writeSmokeOwnership(env, kind) {
  const allowed = allowedEnvKeys(kind);
  if (Object.entries(env).some(([key, value]) => !allowed.has(key) || typeof value !== 'string'))
    throw new Error('Unexpected proof environment');
  const root = env.OPENCODE_E2E_OWNED_ROOT;
  const project = env.OPENCODE_E2E_PROJECT_PATH;
  assertProjectLayout(root, project, kind);
  // Called only after the wrapper creates a fresh, empty disposable child.
  if (fs.readdirSync(project).length !== 0)
    throw new Error('Proof project must be fresh and empty');
  const stat = fs.lstatSync(project);
  fs.writeFileSync(
    path.join(project, PROJECT_OWNERSHIP_FILE),
    JSON.stringify({ version: 1, kind, root, project, dev: stat.dev, ino: stat.ino }),
    { mode: 0o600, flag: 'wx' }
  );
  fs.writeFileSync(path.join(root, OWNERSHIP_FILE), JSON.stringify({ version: 1, kind, env }), {
    mode: 0o600,
    flag: 'wx',
  });
}

// A filesystem ownership contract for accidental/direct invocation, not same-user attestation.
// Validate before any service, socket, credentials or runtime access.
export function assertOwnedSmokeEnvironment(env, kind, site = 'unspecified') {
  let stage = 'opt-ins',
    workerRejection;
  try {
    const allowed = allowedEnvKeys(kind);
    if (
      env.OPENCODE_E2E !== '1' ||
      env[`OPENCODE_E2E_${kind}_TEAM`] !== '1' ||
      env.OPENCODE_DISABLE_AUTOUPDATE !== '1'
    )
      throw new Error();
    for (const key of allowed) {
      if (!OPTIONAL_ENV_KEYS.includes(key) && (typeof env[key] !== 'string' || !env[key].trim()))
        throw new Error();
    }
    stage = 'root-project-identity';
    const root = env.OPENCODE_E2E_OWNED_ROOT;
    const project = env.OPENCODE_E2E_PROJECT_PATH;
    assertProjectLayout(root, project, kind);
    if (project !== env.OPENCODE_E2E_OWNED_PROJECT_PATH) throw new Error();
    const projectMarker = path.join(project, PROJECT_OWNERSHIP_FILE);
    assertPrivatePath(projectMarker, false);
    const ownership = JSON.parse(fs.readFileSync(projectMarker, 'utf8'));
    const stat = fs.lstatSync(project);
    if (
      !isRecord(ownership) ||
      ownership.version !== 1 ||
      ownership.kind !== kind ||
      ownership.root !== root ||
      ownership.project !== project ||
      ownership.dev !== stat.dev ||
      ownership.ino !== stat.ino
    )
      throw new Error();
    stage = 'manifest';
    const marker = path.join(root, OWNERSHIP_FILE);
    assertPrivatePath(marker, false);
    const saved = JSON.parse(fs.readFileSync(marker, 'utf8'));
    if (!isRecord(saved) || saved.version !== 1 || saved.kind !== kind || !isRecord(saved.env))
      throw new Error();
    stage = 'isolated-paths';
    for (const key of ISOLATED_PATH_KEYS) {
      if (
        env[key] !== path.join(root, key.toLowerCase()) ||
        fs.realpathSync(env[key]) !== env[key] ||
        !fs.lstatSync(env[key]).isDirectory()
      )
        throw new Error();
    }
    stage = 'saved-env-equality';
    for (const [key, value] of Object.entries(saved.env)) {
      if (!allowed.has(key) || typeof value !== 'string' || env[key] !== value) throw new Error();
    }
    for (const [key, value] of Object.entries(env)) {
      if (allowed.has(key)) {
        stage = 'saved-env-equality';
        if (!Object.hasOwn(saved.env, key) || saved.env[key] !== value) throw new Error();
      } else {
        stage = 'worker-bookkeeping';
        if (
          !Object.hasOwn(VITEST_ENV_VALUES, key) ||
          typeof value !== 'string' ||
          !VITEST_ENV_VALUES[key].test(value)
        ) {
          const name = Object.hasOwn(VITEST_ENV_VALUES, key) ? key : 'unknown-key';
          stage =
            name === 'unknown-key'
              ? 'worker-bookkeeping-unknown-key'
              : 'worker-bookkeeping-invalid-known-value';
          const shape =
            typeof value !== 'string'
              ? 'non-string'
              : value === ''
                ? 'empty'
                : /^(?:true|false)$/.test(value)
                  ? 'boolean-word'
                  : /^\d+$/.test(value)
                    ? 'digits'
                    : 'other-string';
          workerRejection = `${PROOF_GUARD_SITES.includes(site) ? site : 'unspecified'} ${name} ${shape}`;
          throw new Error();
        }
      }
    }
  } catch {
    if (kind === 'FULL' && env === process.env) {
      try {
        console.error('TEST_FULL_ENVIRONMENT_GUARD ' + stage);
        if (workerRejection) console.error('TEST_FULL_WORKER_REJECTION ' + workerRejection);
      } catch {
        /* Diagnostic output cannot replace the original refusal. */
      }
    }
    throw new Error('Live proof requires an intact wrapper-owned isolated environment');
  }
}

export function isCompleteSmokeProof(proof, kind, models) {
  if (
    !proof ||
    proof.status !== 'passed' ||
    proof.cleanupConfirmed !== true ||
    proof.finalStopConfirmed !== true ||
    proof.independentAssertionsPassed !== true
  )
    return false;
  const names = kind === 'FULL' ? ['alice', 'bob'] : ['zai-one', 'zai-two', 'grok-one', 'grok-two'];
  const nonempty = (value) => typeof value === 'string' && value.length > 0;
  const rowsFor = (rows, key) =>
    Array.isArray(rows) &&
    rows.length === names.length &&
    names.every((name) => rows.filter((row) => row?.[key] === name).length === 1);
  if (!nonempty(proof.runId)) return false;
  if (kind === 'FULL') {
    return (
      proof.model === models[0] &&
      proof.initialStopConfirmed === true &&
      proof.leadAssignedTask?.createdBy === 'team-lead' &&
      proof.leadAssignedTask?.owner === 'alice' &&
      nonempty(proof.leadAssignedTask?.id) &&
      proof.leadAssignedTask?.completed === true &&
      proof.leadAssignedTask?.ownerCommentConfirmed === true &&
      proof.peerSettlement?.settled === true &&
      proof.peerSettlement?.unavailable === false &&
      Array.isArray(proof.peerSettlement?.checks) &&
      proof.peerSettlement.checks.length === 4 &&
      new Set(proof.peerSettlement.checks.map((row) => row.messageId)).size === 4 &&
      proof.peerSettlement.checks.every(
        (row) => nonempty(row.messageId) && row.inboxRead === true && row.readCommitted === true
      ) &&
      nonempty(proof.relaunch?.runId) &&
      proof.relaunch.runId !== proof.runId &&
      names.every((name) => nonempty(proof.initialSessions?.[name])) &&
      new Set(names.map((name) => proof.initialSessions[name])).size === names.length &&
      rowsFor(proof.tasks, 'owner') &&
      proof.tasks.every((task) => nonempty(task.id) && task.status === 'completed') &&
      new Set(proof.tasks.map((task) => task.id)).size === names.length &&
      rowsFor(proof.toolProofs, 'member') &&
      proof.toolProofs.every(
        (row) =>
          row.executionConfirmed === true &&
          row.taskCompletionConfirmed === true &&
          row.peerResponseConfirmed === true
      ) &&
      rowsFor(proof.relaunch.tasks, 'owner') &&
      proof.relaunch.tasks.every(
        (task) =>
          nonempty(task.taskId) &&
          task.status === 'completed' &&
          !proof.tasks.some((initial) => initial.id === task.taskId)
      ) &&
      new Set(proof.relaunch.tasks.map((task) => task.taskId)).size === names.length
    );
  }
  return (
    JSON.stringify(proof.models) === JSON.stringify(models) &&
    rowsFor(proof.sessions, 'name') &&
    proof.sessions.every(
      (session) =>
        nonempty(session.sessionId) &&
        session.model === models[names.indexOf(session.name) < 2 ? 0 : 1]
    ) &&
    new Set(proof.sessions.map((session) => session.sessionId)).size === names.length &&
    rowsFor(proof.tasks, 'owner') &&
    proof.tasks.every((task) => nonempty(task.taskId)) &&
    new Set(proof.tasks.map((task) => task.taskId)).size === names.length &&
    rowsFor(proof.evidence, 'member') &&
    proof.evidence.every(
      (row) =>
        row.status === 'completed' &&
        row.model === models[names.indexOf(row.member) < 2 ? 0 : 1] &&
        proof.tasks.some((task) => task.owner === row.member && task.taskId === row.taskId) &&
        /^[a-f0-9]{64}$/.test(row.sha256) &&
        typeof row.executionMarker === 'string' &&
        row.executionMarker.startsWith(`EXEC:${row.member}:`)
    ) &&
    rowsFor(proof.peerAcknowledgements, 'to') &&
    proof.peerAcknowledgements.every((ack) => {
      const index = names.indexOf(ack.to);
      const row = proof.evidence.find((item) => item.member === ack.to);
      return (
        ack.from === names[(index + 2) % 4] &&
        ack.token === `ACK:${row.executionMarker.slice(`EXEC:${ack.to}:`.length)}`
      );
    })
  );
}

function projectFullChildFailure(stdout, stderr) {
  const result = { diagnosticOnly: true, reportedClass: 'unknown', frame: null };
  let guardStage = 'unknown',
    guardRecords = 0,
    guardComplete = true;
  const observedGuardStages = new Set();
  const streamScan = { stderr: 'non-string', stdout: 'non-string' };
  let additionalFrame = null,
    workerRejection = null,
    workerRejectionConflicting = false;
  for (const [name, raw] of [
    ['stderr', stderr],
    ['stdout', stdout],
  ]) {
    streamScan[name] =
      typeof raw !== 'string'
        ? 'non-string'
        : Buffer.byteLength(raw, 'utf8') > 65536
          ? 'oversized'
          : 'scanned';
    if (streamScan[name] !== 'scanned') {
      guardComplete = false;
      continue;
    }
    const text = raw.replace(/\u001b\[[0-9;]*m/g, '');
    for (const line of text.split(/\r?\n/)) {
      const marker = line.trim(),
        prefix = 'TEST_FULL_ENVIRONMENT_GUARD ';
      const workerPrefix = 'TEST_FULL_WORKER_REJECTION ';
      if (marker.startsWith(workerPrefix)) {
        const parts = marker.slice(workerPrefix.length).split(' ');
        if (
          parts.length === 3 &&
          PROOF_GUARD_SITES.includes(parts[0]) &&
          (parts[1] === 'unknown-key' || Object.hasOwn(VITEST_ENV_VALUES, parts[1])) &&
          WORKER_VALUE_SHAPES.includes(parts[2])
        ) {
          const current = { site: parts[0], key: parts[1], valueShape: parts[2] };
          if (!workerRejection) workerRejection = current;
          else if (
            workerRejection.site !== current.site ||
            workerRejection.key !== current.key ||
            workerRejection.valueShape !== current.valueShape
          )
            workerRejectionConflicting = true;
        }
        continue;
      }
      if (!marker.startsWith(prefix.trimEnd())) continue;
      guardRecords++;
      const stage = marker.startsWith(prefix) ? marker.slice(prefix.length) : '';
      const validStage =
        /^(?:opt-ins|root-project-identity|manifest|isolated-paths|saved-env-equality|worker-bookkeeping(?:-unknown-key|-invalid-known-value)?)$/.test(
          stage
        );
      if (validStage) observedGuardStages.add(stage);
      guardStage = guardRecords === 1 && validStage ? stage : 'unknown';
    }
    if (result.reportedClass === 'unknown') {
      for (const [pattern, kind] of [
        [
          /^Error: Live proof requires an intact wrapper-owned isolated environment/m,
          'environment-guard',
        ],
        [
          /^(?:Error: )?(?:Failed to load|Cannot find module|Failed to resolve import)\b/m,
          'module-load',
        ],
        [/^AssertionError(?: \[ERR_ASSERTION\])?:/m, 'assertion'],
        [/^SyntaxError:/m, 'syntax'],
        [/^TypeError:/m, 'type'],
        [/^ReferenceError:/m, 'reference'],
        [/^Error: (?:Test timed out|Hook timed out|Timed out waiting)\b/m, 'timeout'],
      ])
        if (pattern.test(text)) {
          result.reportedClass = kind;
          break;
        }
    }
    if (result.frame && additionalFrame) continue;
    const frames =
      /^[ \t]*(?:at (?:async )?(?:[A-Za-z_$][A-Za-z0-9_$. ]{0,79} \()?|❯ (?:[A-Za-z_$][A-Za-z0-9_$.]{0,79} )?)(?:file:\/\/\/|\/)?(?:[^()\r\n]{1,1024}\/)?(test\/opencode-proof\.setup\.ts|test\/main\/services\/team\/(?:OpenCodeFullTeamCollaboration\.live\.test|openCodeMixedTeamHarness|openCodeMixedTeamEvidence)\.ts|scripts\/prove-opencode-full-team\.mjs):([1-9]\d{0,5}):([1-9]\d{0,4})\)?\r?$/gm;
    for (const match of text.matchAll(frames)) {
      const line = match[0].trimEnd();
      if (line.includes(' (') !== line.endsWith(')')) continue;
      const frame = {
        owner: match[1].split('/').at(-1),
        line: Number(match[2]),
        column: Number(match[3]),
      };
      if (!result.frame) result.frame = frame;
      else if (
        result.frame.owner !== frame.owner ||
        result.frame.line !== frame.line ||
        result.frame.column !== frame.column
      ) {
        additionalFrame = frame;
        break;
      }
    }
  }
  if (result.reportedClass === 'environment-guard') {
    result.environmentGuardStage = guardComplete && guardRecords === 1 ? guardStage : 'unknown';
    result.environmentGuardObservation = {
      streamScan,
      observedMarker:
        guardRecords === 0
          ? 'none'
          : guardRecords > 1
            ? 'multiple'
            : guardStage === 'unknown'
              ? 'single-invalid'
              : 'single-valid',
      additionalFrame,
      observedGuardStages: [...observedGuardStages],
      ...(workerRejection ? { workerRejection, workerRejectionConflicting } : {}),
    };
  }
  return result;
}

export async function runFullTeamSmoke({
  sourceEnv = process.env,
  preflight = preflightOpenCodeFullTeamEnvironment,
  freeNativePreflight = preflightGenuineFreeNative,
  freePriceAdmission = admitGenuineFreeModel,
  spawn = spawnSync,
  vitestEntryPath = path.join(repoRoot, 'node_modules/vitest/vitest.mjs'),
  log = console.log,
} = {}) {
  if (sourceEnv.OPENCODE_E2E !== '1' || sourceEnv.OPENCODE_E2E_FULL_TEAM !== '1') {
    throw new Error('Explicit OPENCODE_E2E=1 and OPENCODE_E2E_FULL_TEAM=1 opt-in required');
  }
  const authMode = sourceEnv.OPENCODE_E2E_AUTH_MODE ?? 'selected-auth';
  if (!['selected-auth', 'genuine-free'].includes(authMode))
    throw new Error('Invalid FULL auth mode');
  const genuineFree = authMode === 'genuine-free';
  if (
    genuineFree &&
    (sourceEnv.OPENCODE_E2E_TEST_AUTH_PATH !== undefined ||
      sourceEnv.OPENCODE_E2E_TEST_PROJECT_CONFIG_PATH !== undefined ||
      sourceEnv.OPENCODE_E2E_MODEL !== GENUINE_FREE_MODEL)
  ) {
    throw new Error(
      'Genuine-free FULL requires its fixed model without auth or caller config inputs'
    );
  }
  if (
    !path.isAbsolute(vitestEntryPath) ||
    !fs.existsSync(vitestEntryPath) ||
    !fs.statSync(vitestEntryPath).isFile()
  ) {
    throw new Error(
      'Existing local Vitest entrypoint is required; smoke never installs dependencies'
    );
  }
  const explicitProject = sourceEnv.OPENCODE_E2E_PROJECT_PATH;
  let projectPath;
  if (explicitProject !== undefined) {
    if (!explicitProject.trim() || !path.isAbsolute(explicitProject.trim())) {
      throw new Error('OPENCODE_E2E_PROJECT_PATH must be an absolute test-only directory');
    }
    projectPath = fs.realpathSync(explicitProject.trim());
    if (projectPath === fs.realpathSync(repoRoot) || !fs.statSync(projectPath).isDirectory()) {
      throw new Error('The repository root cannot be a smoke project');
    }
    const marker = path.join(projectPath, TEST_PROJECT_MARKER);
    if (
      !fs.lstatSync(marker).isFile() ||
      fs.readFileSync(marker, 'utf8').trim() !== TEST_PROJECT_MARKER_CONTENT
    ) {
      throw new Error(
        `Explicit smoke project requires ${TEST_PROJECT_MARKER} containing ${TEST_PROJECT_MARKER_CONTENT}`
      );
    }
  }
  const model = sourceEnv.OPENCODE_E2E_MODEL?.trim();
  if (!model || !/^[^\s/]+\/[^\s]+$/.test(model)) {
    throw new Error('Set OPENCODE_E2E_MODEL explicitly to the authorized test provider/model');
  }
  const binaryPath =
    sourceEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH?.trim() ||
    sourceEnv.OPENCODE_BIN_PATH?.trim() ||
    sourceEnv.OPENCODE_BIN?.trim();
  if (!binaryPath || !path.isAbsolute(binaryPath) || binaryPath.includes('\0')) {
    throw new Error(
      'Set an explicit absolute OpenCode binary path via CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH, OPENCODE_BIN_PATH, or OPENCODE_BIN'
    );
  }
  const runtimeCli = sourceEnv.CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH?.trim();
  if (!runtimeCli || !path.isAbsolute(runtimeCli)) {
    throw new Error('Set an explicit absolute CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH');
  }
  if (!genuineFree && !sourceEnv.OPENCODE_E2E_TEST_AUTH_PATH?.trim()) {
    throw new Error(
      'Set OPENCODE_E2E_TEST_AUTH_PATH explicitly to the selected provider auth store'
    );
  }
  fs.accessSync(runtimeCli, fs.constants.X_OK);
  fs.accessSync(binaryPath, fs.constants.X_OK);
  let selectedAuth;
  let hasSelectedOAuth = false;
  if (sourceEnv.OPENCODE_E2E_TEST_AUTH_PATH !== undefined) {
    try {
      const sourcePath = sourceEnv.OPENCODE_E2E_TEST_AUTH_PATH.trim();
      if (!path.isAbsolute(sourcePath) || !fs.statSync(sourcePath).isFile()) throw new Error();
      const store = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
      const provider = model.slice(0, model.indexOf('/'));
      if (
        !store ||
        typeof store !== 'object' ||
        Array.isArray(store) ||
        !Object.hasOwn(store, provider)
      )
        throw new Error();
      const entry = store[provider];
      const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;
      if (
        !entry ||
        typeof entry !== 'object' ||
        Array.isArray(entry) ||
        !(
          (entry.type === 'api' && nonempty(entry.key)) ||
          (entry.type === 'oauth' && (nonempty(entry.access) || nonempty(entry.refresh)))
        )
      )
        throw new Error();
      hasSelectedOAuth = entry.type === 'oauth';
      selectedAuth = JSON.stringify({ [provider]: entry });
    } catch {
      // Never attach filesystem/JSON errors: they can contain the source path or token text.
      throw new Error(
        'OPENCODE_E2E_TEST_AUTH_PATH must select an absolute auth file with a valid selected-provider api/oauth record'
      );
    }
  }
  const ownedRoot = allocateSmokeOwnedRoot('opencode-full-team-');
  let ownedProject;
  let exitStatus = 1;
  const proofDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-full-team-proof-'));
  let completedSuccessfully = false;
  try {
    // An explicit marked target is a test-only parent, never the mutable run project itself.
    ownedProject = projectPath
      ? fs.mkdtempSync(path.join(projectPath, 'opencode-full-team-'))
      : path.join(ownedRoot, 'project');
    projectPath = ownedProject;
    fs.mkdirSync(projectPath, { recursive: true, mode: 0o700 });
    projectPath = fs.realpathSync(projectPath);
    ownedProject = projectPath;
    const env = {
      ...Object.fromEntries(
        Object.entries(sourceEnv).filter(([key]) =>
          [
            'PATH',
            'Path',
            'SystemRoot',
            'WINDIR',
            'COMSPEC',
            'PATHEXT',
            'LANG',
            'LC_ALL',
            'CLAUDE_DEV_RUNTIME_ROOT',
            'CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH',
          ].includes(key)
        )
      ),
      CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH: binaryPath,
      OPENCODE_E2E_OWNED_ROOT: ownedRoot,
      OPENCODE_E2E: '1',
      OPENCODE_E2E_FULL_TEAM: '1',
      OPENCODE_E2E_PROJECT_PATH: projectPath,
      OPENCODE_E2E_OWNED_PROJECT_PATH: projectPath,
      OPENCODE_E2E_MODEL: model,
      OPENCODE_E2E_PROOF_DIRECTORY: proofDirectory,
      OPENCODE_DISABLE_AUTOUPDATE: '1',
    };
    // Credentials enter only via the explicit test input above; never inherit auth profiles.
    for (const key of ISOLATED_PATH_KEYS) {
      env[key] = path.join(ownedRoot, key.toLowerCase());
      // The V2 probe store validates, never repairs: every isolated root must
      // be private at creation (0700) or readiness fails probe_store_foreign.
      fs.mkdirSync(env[key], { recursive: true, mode: 0o700 });
    }
    if (selectedAuth !== undefined) {
      const authDirectory = path.join(env.XDG_DATA_HOME, 'opencode');
      fs.mkdirSync(authDirectory, { recursive: true, mode: 0o700 });
      const isolatedAuthPath = path.join(authDirectory, 'auth.json');
      fs.writeFileSync(isolatedAuthPath, selectedAuth, {
        mode: 0o600,
        flag: 'wx',
      });
    }
    env.CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH = resolveLiveSmokeOrchestratorCliPath({
      env,
      repoRoot,
    });
    writeSmokeOwnership(env, 'FULL');
    if (genuineFree) {
      fs.writeFileSync(
        path.join(projectPath, 'opencode.json'),
        JSON.stringify(genuineFreeProjectConfig()),
        {
          flag: 'wx',
          mode: 0o600,
        }
      );
    }
    const projectConfigFile = sourceEnv.OPENCODE_E2E_TEST_PROJECT_CONFIG_PATH;
    if (projectConfigFile) {
      if (!path.isAbsolute(projectConfigFile))
        throw new Error('TEST project config must be absolute');
      const config = JSON.parse(fs.readFileSync(projectConfigFile, 'utf8'));
      if (!config || typeof config !== 'object' || Array.isArray(config))
        throw new Error('TEST project config must be a JSON object');
      fs.writeFileSync(path.join(projectPath, 'opencode.json'), JSON.stringify(config), {
        flag: 'wx',
        mode: 0o600,
      });
    }
    assertOwnedSmokeEnvironment(env, 'FULL');
    log(
      `OpenCode full team proof: ${model}, project ${projectPath}, CLI ${env.CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH}`
    );
    log(`Sanitized progress/proof: ${proofDirectory}`);
    const freeNativeEvidence = genuineFree ? await freeNativePreflight({ env, projectPath }) : null;
    const readiness = await preflight({
      repoRoot,
      projectPath,
      env,
      requiredModels: [model],
      preserveSandboxDataHome: true,
      useManagedRuntimeModels: true,
    });
    if (!readiness.ok) {
      // Provider/CLI failures may include secret material; keep raw state, never print it.
      log(
        `Prerequisite check failed at stage=${readiness.stage}; no inference submitted. Inspect owned state locally.`
      );
      return 1;
    }
    if (genuineFree) {
      const admission = await freePriceAdmission(freeNativeEvidence);
      fs.writeFileSync(
        path.join(proofDirectory, 'free-admission.json'),
        JSON.stringify(admission),
        {
          flag: 'wx',
          mode: 0o600,
        }
      );
      assertGenuineFreeAdmissionFresh(admission);
    }
    const result = spawn(
      process.execPath,
      [
        vitestEntryPath,
        'run',
        '--config',
        path.join(repoRoot, 'vitest.opencode-proof.config.ts'),
        '--maxWorkers=1',
        'test/main/services/team/OpenCodeFullTeamCollaboration.live.test.ts',
      ],
      {
        cwd: repoRoot,
        env,
        stdio: 'pipe',
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        // Vitest allows 35 minutes including owned-host cleanup; the outer
        // process needs a separate five-minute startup/teardown reserve.
        timeout: 40 * 60_000,
        killSignal: 'SIGTERM',
      }
    );
    // Do not echo provider/CLI output: runtime errors can contain credential text.
    if (result.error || result.status !== 0) {
      try {
        const line =
          'TEST_FULL_CHILD_FAILURE ' +
          JSON.stringify(projectFullChildFailure(result.stdout, result.stderr));
        if (Buffer.byteLength(line, 'utf8') <= 1024) log(line);
      } catch {
        /* Observation cannot change the original result or cleanup. */
      }
    }
    if (result.error) throw new Error('Live test process failed; inspect owned state');
    if (result.status === 0) {
      const proof = JSON.parse(fs.readFileSync(path.join(proofDirectory, 'proof.json'), 'utf8'));
      if (!isCompleteSmokeProof(proof, 'FULL', [model])) {
        throw new Error('Live test did not produce complete cleanup-confirmed proof');
      }
      completedSuccessfully = true;
      log(`Sanitized proof preserved: ${proofDirectory}`);
    }
    exitStatus = result.status ?? 1;
  } finally {
    // The caller's marked project is never owned by this wrapper.
    // Preflight can already start managed hosts; retain their state until success is proven.
    if (!completedSuccessfully) {
      log(
        `Smoke failed; preserving owned state for targeted cleanup: ${ownedRoot}, project ${ownedProject}`
      );
    } else if (hasSelectedOAuth) {
      // Custody is based on selected inputs, not raw token changes or runtime authority.
      log(
        `Smoke passed; owned OAuth state retained: ${ownedRoot}, project ${ownedProject}. No credential export performed; reuse requires normal runtime admission.`
      );
    } else {
      if (ownedProject) fs.rmSync(ownedProject, { recursive: true, force: true });
      fs.rmSync(ownedRoot, { recursive: true, force: true });
    }
  }
  return completedSuccessfully ? 0 : exitStatus || 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runFullTeamSmoke()
    .then((status) => {
      process.exitCode = status;
    })
    .catch(() => {
      console.error('OpenCode full team proof failed; inspect the preserved owned state.');
      process.exitCode = 1;
    });
}
