import assert from 'node:assert/strict';
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, matchesGlob } from 'node:path';
import { test } from 'node:test';
import { compileFunction, runInNewContext } from 'node:vm';

import {
  evaluateWorkflowValue,
  HOST_EMULATED_SUPERSESSION_GROUP,
  RUN_SUPERSESSION_POLICY,
  SUPERSESSION_CANCEL,
  SUPERSESSION_GROUP,
} from '../workflows/runSupersession.mts';
import type { ExpressionContext } from '../workflows/runSupersession.mts';
import { supplementalNativeJobs, withoutProvenNativeJobs } from '../../scripts/ci/ci-feedback-native-jobs.mts';
import type { NativeProofMode } from '../../scripts/ci/ci-feedback-native-jobs.mts';
import { nativeProofFixture } from './ciNativeProofFixture.mts';

const deferredJobs = {
  'agent-debug-desktop-e2e': 'desktop',
  codeql: 'analyze',
  'codex-runtime-smoke': 'install',
  'runtime-bootstrap-smoke': 'bootstrap',
  'opencode-desktop-e2e': 'desktop',
  'opencode-packaged-e2e': 'packaged-windows',
  'anthropic-compatible-status-e2e': 'packaged-windows',
  'anthropic-env-portability': 'environment',
  'sentry-owned-process-native': 'native',
  'windows-backfill-diagnostic': 'packaged-backfill',
  'teams-create-page-desktop-e2e': 'creation-page',
};
const workflow = (name: string) =>
  readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
// Exact text of the canonical run supersession policy. Its behavior for every
// event is evaluated by test/workflows/runSupersession.test.ts.
const canonicalConcurrency = `\nconcurrency:\n  group: ${SUPERSESSION_GROUP}\n  cancel-in-progress: ${SUPERSESSION_CANCEL}\n`;
// This file runs before dependency installation, so workflow structure is read
// by indentation instead of a YAML parser.
const jobBody = (source: string, name: string): string => {
  const body = source.split(`\n  ${name}:\n`)[1]?.split(/\n {2}[\w-]+:\n/)[0];
  assert.ok(body, `Missing ${name}`);
  return body;
};
const jobNeeds = (body: string): string[] => {
  const value = /^ {4}needs: (.+)$/m.exec(body)?.[1]?.trim();
  if (!value) return [];
  return value.startsWith('[') ? value.slice(1, -1).split(',').map(need => need.trim()) : [value];
};
const DRAFT_GATE = /^ {4}if: \(?github.event_name != 'pull_request' \|\| github.event.pull_request.draft != true/m;
// A job is Draft-deferred by its own gate or by needing a Draft-gated job:
// a skipped need skips the dependent unless its if: uses a status function.
const isDraftDeferred = (source: string, name: string): boolean => {
  const body = jobBody(source, name);
  if (DRAFT_GATE.test(body)) return true;
  if (/^ {4}if: .*\b(always|cancelled|failure)\(\)/m.test(body)) return false;
  return jobNeeds(body).some(need => isDraftDeferred(source, need));
};
// Intel-bearing matrices are owned by the intel-policy reusable workflow call
// (docs/ci-qualification.md#intel-macos-lanes); this returns its include rows
// and proves the named job consumes exactly that selected matrix.
const intelPolicyMatrix = (source: string, consumer: string): Record<string, string>[] => {
  const policy = jobBody(source, 'intel-policy');
  assert.match(policy, /^ {4}uses: \.\/\.github\/workflows\/intel-mac-lane-policy\.yml$/m);
  const lines = policy.split('\n      matrix-include: |\n')[1]?.split('\n') ?? [];
  const end = lines.findIndex(line => line.trim() !== '' && !line.startsWith('        '));
  const rows = JSON.parse(lines.slice(0, end < 0 ? lines.length : end).join('\n'));
  assert.ok(Array.isArray(rows) && rows.length > 0, 'intel-policy matrix-include must be a JSON array');
  const job = jobBody(source, consumer);
  assert.ok(jobNeeds(job).includes('intel-policy'), consumer + ' must need intel-policy');
  assert.match(job, /^ {6}matrix: \$\{\{ fromJSON\(needs\.intel-policy\.outputs\.matrix\) \}\}$/m);
  return rows;
};

for (const [name, job] of Object.entries(deferredJobs)) {
  test(`${name}: defer drafts and run on Ready`, () => {
    const source = workflow(name);
    const trigger = source.split('\njobs:')[0];
    assert.match(
      trigger,
      /pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review, converted_to_draft(?:, labeled)?\]/
    );
    assert.match(trigger, /workflow_dispatch:/);
    assert.ok(isDraftDeferred(source, job), `${job} must defer Draft directly or through a Draft-gated need`);
  });
}

test('Linux native proof installs with workspace Node before selecting Host Node', () => {
  const job = jobBody(workflow('sentry-owned-process-native'), 'linux-registered');
  const workspaceNode = job.indexOf('node-version-file: .node-version');
  const install = job.indexOf('node ./scripts/ci/install-dependencies-with-retry.mjs');
  const hostNode = job.indexOf('node-version: 24.21.0');
  const hostGate = job.indexOf('name: Genuine Host Node pidfs and cold-original gates');
  assert.ok(workspaceNode >= 0 && workspaceNode < install, 'Frozen workspace install must use the root Node pin');
  assert.ok(install < hostNode && hostNode < hostGate, 'Host proof must select its pinned Node after installation');
});

test('Windows console Electron GUI stages pinned prerequisites before boot', () => {
  // This policy test runs before dependencies are installed. Inspect the YAML
  // job/step structure by indentation, not comments or another job's text.
  const lines = workflow('windows-teammate-console-native').split('\n');
  const start = lines.indexOf('  windows-electron-console:');
  assert.ok(start >= 0, 'Windows Electron E2E job missing');
  const nextJob = lines.findIndex((line, i) => i > start && /^ {2}[\w-]+:\s*$/.test(line));
  const job = lines.slice(start, nextJob < 0 ? lines.length : nextJob);
  const env = job.indexOf('    env:');
  const steps = job.indexOf('    steps:');
  assert.ok(env >= 0 && steps > env, 'Windows GUI job environment or steps missing');
  assert.ok(job.slice(env + 1, steps).includes('      AGENT_TEAMS_INSTALL_PROFILE: node-ci'),
    'The installer must inherit the node-ci profile');
  const commands = job.flatMap((line) => {
    const match = /^ {8}run: (.+)$/.exec(line);
    return match && match[1] !== '|' ? [match[1]] : [];
  });
  let previous = -1;
  for (const command of [
    'node ./scripts/ci/install-dependencies-with-retry.mjs',
    'node ./scripts/ensure-electron-install.cjs --strict',
    'node ./scripts/ensure-terminal-platform-runtime.mjs',
    'node scripts/e2e/teams-create-page-desktop.mjs --windows-console-only',
  ]) {
    const index = commands.findIndex((value, i) => i > previous && value === command);
    assert.ok(index > previous, `Missing or out-of-order executable step: ${command}`);
    previous = index;
  }
});

test('native packaged dispatch guards remain intact', () => {
  const source = workflow('opencode-packaged-e2e');
  assert.match(
    source,
    /\) && inputs.native_sdk_ref == '' && !inputs.native_source_only && !inputs.native_provider_only/
  );
  assert.equal(
    (
      source.match(
        /if: github.event_name == 'workflow_dispatch' && \(inputs.native_sdk_ref != '' \|\| inputs.native_source_only \|\| inputs.native_provider_only\)/g
      ) ?? []
    ).length,
    2
  );
});

test('security schedules and main push triggers remain available', () => {
  assert.match(workflow('codeql'), /schedule:\n {4}- cron:/);
  for (const name of ['codeql', 'codex-runtime-smoke', 'runtime-bootstrap-smoke', 'windows-teammate-console-native']) {
    assert.match(workflow(name), /push:\n {4}branches: \[main\]/);
  }
});

test('announcement validation still runs on drafts', () => {
  assert.doesNotMatch(workflow('announcements-content'), /draft/);
});

test('automatic checks use the canonical run supersession policy verbatim', () => {
  for (const name of RUN_SUPERSESSION_POLICY.canonical) {
    const trigger = workflow(name).split('\njobs:')[0];
    assert.ok(trigger.includes(canonicalConcurrency), `${name}: non-canonical concurrency`);
  }
});

test('only Host Desktop retains its exact isolated v2 namespace and canonical cancellation', () => {
  assert.deepEqual(RUN_SUPERSESSION_POLICY.isolatedV2, ['host-emulated-acceptance']);
  const trigger = workflow('host-emulated-acceptance').split('\njobs:')[0]
    .replace(/^ {2}#[^\n]*\n/gm, '');
  const isolatedConcurrency = `\nconcurrency:\n  group: ${HOST_EMULATED_SUPERSESSION_GROUP}\n  cancel-in-progress: ${SUPERSESSION_CANCEL}\n`;
  assert.ok(trigger.includes(isolatedConcurrency), 'Host Desktop must retain the one exact migrated namespace');
  assert.ok(!trigger.includes(canonicalConcurrency), 'the obsolete v1 group must not be restored');
});

test('Host Review verifies the complete real sentinel journal even with no provider invocation', () => {
  const source = workflow('host-emulated-acceptance');
  const start = source.indexOf('            // Provider-free original UI proofs');
  const end = source.indexOf('            const proof =', start);
  assert.ok(start >= 0 && end > start, 'original census qualification branch missing');
  const branch = source.slice(start, end);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-review-census-')));
  const log = join(root, 'sentinel-invocations.ndjson');
  const receipt = (rows: Record<string, unknown>[], preQuitCount = rows.length) => ({
    sentinel: rows.slice(0, preQuitCount), preQuitSentinelCount: preQuitCount,
    finalSentinelCensus: {
      invocations: rows, legacyForkInvocations: 0, preQuitCount,
      postQuitOrCleanupInvocations: rows.slice(preQuitCount),
      refusedInvocations: rows.filter(row => row.allowed !== true),
    },
  });
  const verify = (mode: string, value: ReturnType<typeof receipt>) => compileFunction(branch,
    ['mode', 'receipt', 'root', 'assert', 'join', 'lstatSync', 'realpathSync', 'readFileSync']
  )(mode, value, root, assert, join, lstatSync, realpathSync, readFileSync);
  const providerFree = ['task-board-ui', 'process-cold-ui', 'review-ui', 'review-readback-ui', 'team-ui'];
  const collaboration = 'emulated-collaboration-ui';
  const descriptor = join(root, 'desktop-descriptor.json');
  const managing = (...runtimeIds: string[]) =>
    writeFileSync(descriptor, JSON.stringify({ management: runtimeIds.flatMap(runtimeId => [{ runtimeId }, { runtimeId }]) }));
  try {
    writeFileSync(log, '');
    for (const mode of providerFree) verify(mode, receipt([]));
    for (const mode of ['emulated-management-ui', 'native-review-ui']) {
      assert.throws(() => verify(mode, receipt([])), { code: 'ERR_ASSERTION' });
    }
    assert.throws(() => verify(collaboration, receipt([])), { code: 'ENOENT' });
    managing('claude', 'codex', 'opencode');
    verify(collaboration, receipt([]));
    managing('claude', 'codex');
    assert.throws(() => verify(collaboration, receipt([])), { code: 'ERR_ASSERTION' });
    managing('claude', 'codex', 'opencode');
    const rows = [{ executable: 'opencode', allowed: true }, { executable: 'shell-env', allowed: true }];
    writeFileSync(log, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    assert.throws(() => verify(collaboration, receipt(rows, 1)), { code: 'ERR_ASSERTION' });
    for (const mode of providerFree) {
      verify(mode, receipt(rows, 1));
      assert.throws(() => verify(mode, receipt([])), { code: 'ERR_ASSERTION' });
      const mismatch = receipt(rows, 1);
      mismatch.finalSentinelCensus.postQuitOrCleanupInvocations = [];
      assert.throws(() => verify(mode, mismatch), { code: 'ERR_ASSERTION' });
    }
    for (const row of [{ executable: 'claude-multimodel', allowed: true }, { executable: 'opencode', allowed: false }]) {
      writeFileSync(log, JSON.stringify(row) + '\n');
      for (const mode of providerFree) assert.throws(() => verify(mode, receipt([row])), { code: 'ERR_ASSERTION' });
    }
    rmSync(log);
    for (const mode of providerFree) assert.throws(() => verify(mode, receipt([])), { code: 'ENOENT' });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('existing Darwin V2 UI lanes declare an exact TEST candidate without product admission', async () => {
  const source = workflow('host-emulated-acceptance');
  const { hostEmulatedMatrix } = await import('../../scripts/ci/host-emulated-matrix.mjs');
  const full = hostEmulatedMatrix({ eventName: 'workflow_dispatch', labels: [] });
  const candidates = full.include.filter((row) => row['candidate-build']);
  assert.deepEqual(
    candidates.map((row) => row.lane),
    ['opencode-v2-review-quit', 'opencode-v2-resume-chat']
  );
  const lanes = ['opencode-v2-review', 'opencode-v2-quit-active', 'opencode-v2-quit-pending-open',
    'opencode-v2-resume', 'opencode-v2-chat-attachments'];
  assert.deepEqual(
    candidates.flatMap((row) => row.v2Journeys!.map((journey) => journey.lane)),
    lanes
  );
  for (const row of candidates) {
    assert.equal(row.runner, 'macos-15');
    assert.equal(row.platform, 'darwin-arm64');
    assert.equal(row['candidate-build'], '24H241');
  }
  const pr = hostEmulatedMatrix({ eventName: 'pull_request', labels: [] });
  assert.ok(pr.lane.includes('opencode-v2-management'));
  assert.ok(!pr.include || !pr.include.some((row) => row.runner === 'macos-15'));
  assert.deepEqual(hostEmulatedMatrix({ eventName: 'pull_request', labels: ['full-e2e'] }), full);
  assert.deepEqual(hostEmulatedMatrix({ eventName: 'schedule', labels: [] }), full);
  const prepare = source.split('      - name: Prepare exact OpenCode V2 Bun and engine graph\n')[1]?.split('\n      - name:')[0];
  assert.ok(prepare);
  assert.match(prepare, /OPENCODE_V2_TEST_DARWIN_CANDIDATE_BUILD: \$\{\{ matrix\.candidate-build \}\}/);
  const staging = readFileSync(new URL('../../scripts/legacy-agent-host/prepare-opencode-v2-native.ts', import.meta.url), 'utf8');
  const start = staging.indexOf('      const productAdmitted = isQualifiedDarwinBuild(osBuild);');
  const end = staging.indexOf("      evidence.stage = 'native-artifact';", start);
  assert.ok(start >= 0 && end > start);
  const qualify = (candidate: string | undefined) => {
    const env = { OPENCODE_V2_EMBEDDED_PRODUCT_ADMITTED: '1' }, evidence: Record<string, unknown> = {};
    runInNewContext(staging.slice(start, end), { assert, env, evidence, osBuild: '24H241',
      isQualifiedDarwinBuild: () => false,
      process: { arch: 'arm64', env: { OPENCODE_V2_TEST_DARWIN_CANDIDATE_BUILD: candidate } } });
    return { env, evidence };
  };
  const nativeWorkflow = workflow('opencode-v2-stage1-preflight');
  assert.match(jobBody(nativeWorkflow, 'embedded-v2-native-host'),
    /OPENCODE_V2_TEST_DARWIN_CANDIDATE_BUILD: \$\{\{ matrix\.candidate-build \}\}/);
  const nativeRows = intelPolicyMatrix(nativeWorkflow, 'embedded-v2-native-host')
    .filter(row => row.runner === 'macos-15' && row.platform === 'darwin-arm64');
  assert.equal(nativeRows.length, 1, 'exactly one native darwin-arm64 row');
  const nativeCandidate = nativeRows[0]?.['candidate-build'];
  assert.equal(qualify(nativeCandidate).env.OPENCODE_V2_EMBEDDED_PRODUCT_ADMITTED, '0');
  for (const candidate of [undefined, '24H232']) assert.throws(() => qualify(candidate), { code: 'ERR_ASSERTION' });
  assert.deepEqual(qualify('24H241'), { env: {
    OPENCODE_V2_EMBEDDED_PRODUCT_ADMITTED: '0', OPENCODE_V2_EMBEDDED_DARWIN_CANDIDATE_BUILD: '24H241',
    OPENCODE_V2_EMBEDDED_DARWIN_CANDIDATE_ARCH: 'arm64',
  }, evidence: { productTupleAdmitted: false } });
});

test('policy tests run before main CI planning, without dependency installation', () => {
  const source = workflow('ci').split('\n  feedback:')[0];
  assert.match(source, /node --test test\/scripts\/ciOptionalWorkflows.test.mts/);
  assert.ok(
    source.indexOf('ciOptionalWorkflows.test.mts') < source.indexOf('ci-feedback.mts plan')
  );
  assert.doesNotMatch(source, /Install dependencies/);
  // MCP tests import the separately installed tools and cannot run in this job.
  assert.doesNotMatch(source, /node --test tools\/agent-debug\/\*\.test\.mts/);
  assert.doesNotMatch(source, /mcp-stderr\.test\.mts/);
  const desktop = workflow('agent-debug-desktop-e2e');
  assert.ok(desktop.indexOf('npm ci --prefix tools/agent-debug') >= 0);
  assert.ok(
    desktop.indexOf('npm ci --prefix tools/agent-debug') <
      desktop.indexOf('node --test tools/agent-debug/*.test.mts')
  );
});

for (const [name, dispatchInput] of [
  ['stage1-desktop-canary', 'stage1_desktop'],
  ['stage1-desktop', 'stage1_desktop'],
  ['stage1-process-qualification', 'stage1_process_qualification'],
] as const) {
  test(`${name}: native qualification follows the authenticated CI plan`, () => {
    const body = workflow('ci').split(`\n  ${name}:\n`)[1]?.split(/\n {2}[\w-]+:\n/)[0];
    const condition = body?.match(/\n {4}if: >-\n([\s\S]*?)\n {4}runs-on:/)?.[1];
    assert.ok(body && condition, `Missing original ${name} selection`);
    const repository = '777genius/agent-teams-ai';
    const pull = {
      draft: false,
      base: { ref: 'feat/provider-migration-stage-1' },
      head: { ref: 'fix/stage1-proof', repo: { full_name: repository } },
    };
    const github = {
      repository,
      event_name: 'pull_request',
      event: { action: 'synchronize', pull_request: pull },
    };
    const full = { full: 'true', metadata: 'false' };
    const selected = (
      outputs: Record<string, string> = full,
      context: ExpressionContext = {}
    ) => evaluateWorkflowValue(`\${{ ${condition} }}`, {
      github, inputs: {}, needs: { plan: { result: 'success', outputs } }, ...context,
    });
    const edit = (changes: ExpressionContext) => ({
      github: { ...github, event: { ...github.event, action: 'edited', changes } },
    });
    assert.equal(selected({ full: 'false', metadata: 'true' }, edit({ body: { from: 'Old body' } })),
      false, 'authenticated metadata must not duplicate original native qualification');
    assert.equal(selected({ full: 'true', metadata: 'true' }), false);
    assert.equal(selected({ full: 'false', metadata: 'false' }), false);
    assert.equal(selected({}), false, 'missing planning output cannot admit native work');
    assert.match(body, name === 'stage1-desktop'
      ? /^ {4}needs: \[plan, stage1-desktop-canary\]$/m
      : /^ {4}needs: plan$/m, 'selection must wait for the actual plan');
    for (const action of ['opened', 'synchronize', 'reopened', 'ready_for_review', 'labeled']) {
      assert.equal(selected(full, {
        github: { ...github, event: { ...github.event, action } },
      }), true, `ready ${action} retains original native selection`);
    }
    for (const changes of [
      { base: { ref: { from: 'main' } } },
      { body: { from: 'Old body' }, unknown: {} },
      { body: { from: 'Old body' } },
    ]) {
      assert.equal(selected(full, edit(changes)), true,
        'retarget, unknown edit and rejected-producer full fallback still qualify code');
    }
    const withPull = (value: typeof pull) => ({
      github: { ...github, event: { ...github.event, pull_request: value } },
    });
    assert.equal(selected(full, withPull({ ...pull, draft: true })), false);
    assert.equal(selected(full, withPull({ ...pull, base: { ref: 'main' } })), false);
    const integration = { ...pull, base: { ref: 'main' },
      head: { ...pull.head, ref: 'feat/provider-migration-stage-1' } };
    assert.equal(selected(full, withPull(integration)), true);
    assert.equal(selected(full, withPull({ ...integration,
      head: { ...integration.head, repo: { full_name: 'contributor/agent-teams-ai' } } })), false);
    const dispatch = { github: { ...github, event_name: 'workflow_dispatch' } };
    assert.equal(selected(full, dispatch), false);
    assert.equal(selected(full, { ...dispatch, inputs: { [dispatchInput]: false } }), false);
    assert.equal(selected(full, { ...dispatch, inputs: { [dispatchInput]: true } }), true);
  });
}

test('Stage 1 Desktop canary is one existing leg with the same selection and steps', () => {
  const source = workflow('ci');
  const section = (key: string) => source.split(`\n  ${key}:\n`)[1]?.split(/\n {2}[\w-]+:\n/)[0] ?? '';
  const legs = (body: string) => [...body.matchAll(/^ {12}label: (.+)$/gm)].map((match) => match[1]);
  const canary = section('stage1-desktop-canary');
  const desktop = section('stage1-desktop');
  const header = (body: string, from: RegExp) => body.split('    strategy:\n')[0]!.split(from)[1];
  assert.equal(header(canary, /^ {4}needs: plan\n/m), header(desktop, /^ {4}needs: \[plan, stage1-desktop-canary\]\n/m),
    'canary must keep the original selection, runner and timeout');
  assert.match(canary, /^ {4}name: Stage 1 source Desktop \(mixed Create and Launch with OpenCode V2\)$/m);
  assert.deepEqual(legs(canary), ['mixed Create and Launch with OpenCode V2']);
  assert.equal(legs(desktop).length, 15);
  assert.ok(!legs(desktop).includes('mixed Create and Launch with OpenCode V2'), 'no duplicate leg');
  assert.match(desktop, /^ {4}env: &stage1_desktop_env$/m);
  assert.match(desktop, /^ {4}steps: &stage1_desktop_steps$/m);
  assert.match(canary, /^ {4}env: \*stage1_desktop_env\n {4}steps: \*stage1_desktop_steps$/m);
  assert.doesNotMatch(canary, /fail-fast|continue-on-error/);
});

test('native proof roster matches actual PR selectors and original receipt steps', () => {
  const repository = '777genius/agent-teams-ai';
  const stage1 = 'feat/provider-migration-stage-1';
  const frontend = 'feat/provider-host-frontend-parity-20261112';
  const cases: [string, string, string, number, boolean][] = [
    ['ordinary', 'main', 'fix/ci', 12, true],
    ['integration child', stage1, 'fix/ci', 1310, true],
    ['integration fork', stage1, 'fix/ci', 1310, false],
    ['integration to main', 'main', stage1, 982, true],
    ['integration fork to main', 'main', stage1, 982, false],
    ['frontend base', frontend, 'fix/ci', 1220, true],
    ['frontend head', 'feature/other', frontend, 1186, true],
    ['explicit primary Codex route', 'feature/other', stage1, 982, true],
    ['CI-only frozen snapshot', 'main', 'ci/pr982-frozen-b0b518ab', 1394, true],
    ['CI-only frozen snapshot fork', 'main', 'ci/pr982-frozen-b0b518ab', 1394, false],
    ['large OpenCode Host proof', 'fix/pr982-green-ci', 'fix/issue1420-host', 1437, true],
    ['large OpenCode Host proof fork', 'fix/pr982-green-ci', 'fix/issue1420-host', 1437, false],
    ['other main head with same name', 'main', 'ci/pr982-frozen-b0b518ab', 1395, true],
    ['retained draft exception', frontend, 'fix/frontend-parity-completion-20261113', 1192, true],
    ['retained draft wrong number', frontend, 'fix/frontend-parity-completion-20261113', 1193, true],
    ['retained draft wrong base', 'feature/other', 'fix/frontend-parity-completion-20261113', 1192, true],
    ['retained draft wrong head', frontend, 'fix/other', 1192, true],
    ['retained draft fork', frontend, 'fix/frontend-parity-completion-20261113', 1192, false],
  ];
  const run = { id: 100, run_attempt: 1, head_sha: 'a'.repeat(40), updated_at: '2026-11-26T02:00:00Z' };
  for (const mode of ['full', 'draft', 'metadata'] as NativeProofMode[]) {
    for (const [label, base, head, number, sameRepository] of cases) {
      const pr = { number, draft: mode === 'draft', base: { ref: base },
        head: { ref: head, repo: { full_name: sameRepository ? repository : 'contributor/agent-teams-ai' } } };
      const actual = nativeProofFixture(pr, run, mode);
      const expected = supplementalNativeJobs(pr, repository, mode);
      assert.deepEqual(actual.jobs.map(({ name, conclusion }) => ({ name, conclusion })),
        expected.map(({ name, conclusion }) => ({ name, conclusion })), `${mode}: ${label}`);
      for (const selected of expected) {
        const actualJob = actual.jobs.find((job) => job.name === selected.name)!;
        const steps = actualJob.steps as { name: string }[];
        for (const name of selected.requiredSteps) {
          assert.equal(steps.filter((step) => step.name === name).length, 1,
            `${selected.name}: mandatory original step must be unconditional or always(): ${name}`);
        }
      }
      const gate = { name: 'Full qualification', conclusion: mode === 'draft' ? 'failure' : 'success',
        steps: [...actual.gateSteps, { name: 'Require complete current-code qualification',
          status: 'completed', conclusion: mode === 'draft' ? 'failure' : mode === 'metadata' ? 'skipped' : 'success' }] };
      assert.deepEqual(withoutProvenNativeJobs([...actual.jobs, gate], run, pr, repository, mode, true),
        [gate], `${mode}: ${label}: native normalization preserves the original core gate outcome`);
    }
  }
});

test('selected native Desktop acceptance is required by the existing Full qualification', () => {
  const source = workflow('ci');
  assert.doesNotMatch(source, /retained-opencode-coexistence|TEST-retained-release-158|OPENCODE_V1_V2_RETAINED_/,
    'Host-only CI never stages the legacy fork release');
  const job = source.split('\n  opencode-source-selection-desktop:\n')[1]?.split(/\n {2}[\w-]+:\n/)[0];
  const gate = source.split('\n  full-qualification:\n')[1];
  assert.ok(job && gate);
  const selectedJob = job.match(/\n {4}if: >-\n([\s\S]*?)\n {4}runs-on:/)?.[1].trim();
  const selectedGate = gate.match(/Require selected Host OpenCode source selection Desktop qualification\n {8}if: >-\n([\s\S]*?)\n {8}env:/)?.[1].trim();
  assert.ok(selectedJob && selectedGate);
  assert.equal(selectedJob.replace(/\s+/g, ' '), selectedGate.replace(/\s+/g, ' '),
    'job selection and required-outcome selection cannot diverge');
  assert.match(selectedJob, /needs\.plan\.outputs\.full == 'true'/);
  assert.match(selectedJob, /needs\.plan\.outputs\.reuse == 'false'/);
  assert.match(selectedJob, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(gate, /needs:\s*\[[\s\S]*?opencode-source-selection-desktop[\s\S]*?\]/);
  assert.match(gate, /SOURCE_SELECTION_RESULT: \$\{\{ needs\.opencode-source-selection-desktop\.result \}\}/);
  assert.match(gate, /run: test "\$SOURCE_SELECTION_RESULT" = success/);
  assert.doesNotMatch(job.split('\n    steps:\n')[0], /\$\{\{\s*runner\./,
    'runner context is unavailable before a job is allocated');
  assert.match(job, /printf 'TMPDIR=%s\\n' "\$RUNNER_TEMP" >> "\$GITHUB_ENV"/);
  assert.doesNotMatch(job, /continue-on-error:/);
  assert.doesNotMatch(job, /\.runtime-download\/|agent_teams_orchestrator|COEXISTENCE/,
    'source selection uses no fork release, donor or helper checkout');
  for (const generation of ['V1', 'V2']) {
    assert.match(job, new RegExp(`OPENCODE_${generation}_UI_SOURCE_SELECTION_GO: '1'`));
    assert.match(job, new RegExp(`OPENCODE_${generation}_UI_SOURCE_INPUTS_RECEIPT: \\$\\{\\{ runner\\.temp \\}\\}/opencode-source-selection-${generation.toLowerCase()}-inputs\\.json`));
  }
  assert.equal(job.match(/node scripts\/legacy-agent-host\/prepare-opencode-source-selection\.ts/g)?.length, 2);
  assert.equal(job.match(/dbus-run-session -- node scripts\/e2e\/pr-monitor\/linux-session\.ts --opencode-source-selection/g)?.length, 3);
  assert.match(job, /for mode in direct wrapper; do/);
  assert.match(job, /phase\.freeCatalog\.snapshotModel/);
  const session = readFileSync(new URL('../../scripts/e2e/pr-monitor/linux-session.ts', import.meta.url), 'utf8');
  assert.match(session, /const sourceSelection = process\.argv\.includes\('--opencode-source-selection'\);/);
  assert.match(session,
    /if \(sourceSelection\) \{\s*assert\.equal\(\[process\.env\.OPENCODE_V1_UI_SOURCE_SELECTION_GO, process\.env\.OPENCODE_V2_UI_SOURCE_SELECTION_GO\]\s*\.filter\(\(value\) => value === '1'\)\.length, 1, '[^']+'\);\s*assert\.deepEqual\(process\.argv\.slice\(2\), \['--opencode-source-selection'\]\);/);
  assert.match(session,
    /const harness = start\(process\.execPath, hostSkills \? \[\s*fileURLToPath\(new URL\('\.\.\/\.\.\/legacy-agent-host\/desktop-backend-smoke\.ts', import\.meta\.url\)\),\s*\] : sourceSelection \? \[\s*'--test',\s*fileURLToPath\(new URL\('\.\.\/\.\.\/legacy-agent-host\/desktop-runtime-source-selection\.native\.ts', import\.meta\.url\)\),\s*\] : \[/);
  assert.match(session,
    /const exitCode = await new Promise<number>\(\(resolve\) => \{\s*harness\.once\('error', \(\) => resolve\(1\)\);\s*harness\.once\('exit', \(code\) => resolve\(code \?\? 1\)\);\s*\}\);\s*process\.exitCode = exitCode;/);
  for (const step of ['Require original V2 source owners Repair member selection and cold history',
    'Require original source publication active-session isolation and cold readback']) {
    const body = job.split(`      - name: ${step}\n`)[1]?.split('\n      - name:')[0];
    assert.ok(body, step);
    assert.match(body, /^ {8}if: always\(\)\n/, `${step} runs after a failed producer`);
    assert.match(body, /assert\.equal\(r\.status, 'PASS'\); assert\.equal\(r\.cleanup, true\)/);
  }
  const sqlite = job.split('      - name: Rebuild original SQLite for the pinned Electron ABI\n')[1]?.split('\n      - name:')[0];
  assert.ok(sqlite);
  assert.match(sqlite, /require\('electron\/package\.json'\)\.version, '44\.10\.1'/);
  assert.match(sqlite, /pnpm exec electron-rebuild --module-dir \. --force --only better-sqlite3 --version 44\.10\.1/);
  assert.doesNotMatch(sqlite, /--input-type/, 'node-gyp file children cannot inherit a stdin-only Node input type');
  const account = source.split('\n  codex-login-desktop:\n')[1]?.split(/\n {2}[\w-]+:\n/)[0];
  const selectedAccount = account?.match(/\n {4}if: >-\n([\s\S]*?)\n {4}runs-on:/)?.[1].trim();
  const requiredAccount = gate.match(/Require selected Codex login and protocol-peer schedule qualification\n {8}if: >-\n([\s\S]*?)\n {8}env:/)?.[1].trim();
  assert.ok(selectedAccount && requiredAccount);
  assert.equal(selectedAccount.replace(/\s+/g, ' '), requiredAccount.replace(/\s+/g, ' '),
    'every selected Codex login/protocol-peer schedule run must succeed for the aggregate gate');
  assert.match(selectedAccount, /github\.event_name == 'workflow_dispatch' && inputs\.stage1_desktop/);
  assert.match(selectedAccount, /github\.event\.pull_request\.number == 982/);
  assert.match(selectedAccount, /github\.event\.pull_request\.head\.ref == 'feat\/provider-migration-stage-1'/);
  assert.match(selectedAccount, /github\.event\.pull_request\.draft == false/);
  assert.match(selectedAccount, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(gate, /needs:\s*\[[\s\S]*?codex-login-desktop[\s\S]*?\]/);
  assert.match(gate, /CODEX_LOGIN_RESULT: \$\{\{ needs\.codex-login-desktop\.result \}\}/);
  assert.match(gate, /run: test "\$CODEX_LOGIN_RESULT" = success/);
  assert.doesNotMatch(account!, /continue-on-error:/);
  assert.match(account!, /uses: \.\/\.github\/actions\/prepare-host-emulated-inputs/);
  assert.match(account!, /emulated-codex-login-ui emulated-claude-runtime-ui emulated-codex-runtime-ui/);
  assert.doesNotMatch(account!, /LEGACY_DESKTOP_CODEX_PATH|LEGACY_DESKTOP_PROOF_MODE: ['"]codex-login-ui['"]|codex-account-auth/,
    'native schedule qualification must not enable native Desktop vendor authentication');
  const schedules = account!.split('      - name: Verify finite native Claude and Codex scheduled runs\n')[1]?.split('\n      - name:')[0];
  assert.ok(schedules, 'the original P04/P10 native schedule proof remains mandatory when this job is selected');
  assert.match(schedules, /spawnSync\(process\.execPath, \['--test', 'packages\/legacy-agent-host\/tests\/scheduled-run-host\.native\.ts'\]/);
  assert.match(schedules, /LEGACY_SCHEDULE_NATIVE_GO: '1', LEGACY_SCHEDULE_SOURCE_HEAD: process\.env\.CODEX_LOGIN_SOURCE_HEAD/);
  assert.match(schedules, /assert\.equal\(run\.error, undefined\); assert\.equal\(run\.status, 0\)/);
  assert.match(schedules, /for \(const provider of \['claude', 'codex'\]\)/);
  assert.match(schedules, /assert\.equal\(receipt\.status, 'PASS'\); assert\.equal\(receipt\.provider, provider\)/);
  assert.match(schedules, /assert\.equal\(receipt\.sourceHead, process\.env\.CODEX_LOGIN_SOURCE_HEAD\)/);
  assert.match(schedules, /assert\.equal\(receipt\.cleanup, true\); assert\.equal\(receipt\.frozen, true\)/);
});

test('GitHub Pages: production deployment requires the main branch', () => {
  const source = workflow('landing');
  const mainOnly = "github.event_name != 'pull_request' && github.ref == 'refs/heads/main'";
  assert.match(source, / {2}workflow_dispatch:\n/);
  for (const location of [
    /- uses: actions\/configure-pages@v6\n\s+if: ([^\n]+)/,
    /- uses: actions\/upload-pages-artifact@v5\n\s+if: ([^\n]+)/,
    /\n {2}deploy:\n[\s\S]*?\n {4}if: ([^\n]+)/,
    /\n {2}smoke:\n[\s\S]*?\n {4}if: ([^\n]+)/,
  ]) {
    assert.equal(source.match(location)?.[1], mainOnly);
  }
});


/**
 * Emulate GitHub's ordered workflow path evaluation for the small maintained
 * Kanban-exclusion policy. A later negative pattern withdraws a broad include;
 * any other matching positive path in the PR still schedules the workflow.
 */
function pathsForTrigger(name: string, event: 'pull_request' | 'push'): string[] {
  const lines = workflow(name).split('\n');
  const start = lines.indexOf('  ' + event + ':');
  assert.ok(start >= 0, name + ': missing ' + event);
  const end = lines.findIndex((line, i) => i > start && /^ {2}[\w-]+:\s*$/.test(line));
  const block = lines.slice(start, end >= 0 ? end : lines.length);
  const paths = block.indexOf('    paths:');
  assert.ok(paths >= 0, name + ': missing path filter');
  const patterns: string[] = [];
  for (const line of block.slice(paths + 1)) {
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    const entry = /^ {6}- (.+)$/.exec(line);
    if (!entry) break;
    const value = entry[1].trim();
    patterns.push(value.replace(/^(['"])(.*)\1$/, '$2'));
  }
  return patterns;
}

function selectedByPaths(patterns: string[], path: string): boolean {
  let selected = false;
  for (const pattern of patterns) {
    const negative = pattern.startsWith('!');
    if (matchesGlob(path, negative ? pattern.slice(1) : pattern)) selected = !negative;
  }
  return selected;
}

test('Kanban-only changes trigger dedicated E2E, not unrelated create/template E2E', () => {
  const kanban = 'src/renderer/components/team/kanban/KanbanBoard.tsx';
  const sharedTeam = 'src/renderer/components/team/TeamDetailView.tsx';
  const create = 'src/renderer/components/team/CreateTeamPage.tsx';
  const template = 'src/features/custom-team-templates/renderer/ui/CustomTemplateDialog.tsx';
  const scenarios = [
    ['custom-team-templates-desktop-e2e', ['pull_request'] as const],
    ['teams-create-page-desktop-e2e', ['pull_request', 'push'] as const],
  ] as const;
  for (const [name, events] of scenarios) {
    for (const event of events) {
      const paths = pathsForTrigger(name, event);
      const include = paths.indexOf('src/renderer/components/team/**');
      const exclude = paths.indexOf('!src/renderer/components/team/kanban/**');
      assert.ok(include >= 0 && exclude > include, name + ' must preserve ordered exclusion');
      assert.equal(selectedByPaths(paths, kanban), false, name + ': Kanban-only must skip');
      assert.equal(selectedByPaths(paths, sharedTeam), true, name + ': shared team must run');
      assert.equal(selectedByPaths(paths, create), true, name + ': create-page changes must run');
      assert.equal(selectedByPaths(paths, template), name === 'custom-team-templates-desktop-e2e');
      assert.equal(
        [kanban, sharedTeam].some((path) => selectedByPaths(paths, path)),
        true, name + ': combined Kanban and shared-team change must run',
      );
    }
  }
  for (const event of ['pull_request', 'push'] as const) {
    assert.equal(
      selectedByPaths(pathsForTrigger('kanban-table-desktop-e2e', event), kanban),
      true, 'dedicated Kanban E2E must keep all board changes',
    );
  }
});

test('heavy team-history and template E2E defer Draft but run on Ready/main/manual', () => {
  const gate = "if: github.event_name != 'pull_request' || github.event.pull_request.draft != true";
  for (const [name, job] of [
    ['custom-team-templates-desktop-e2e', 'desktop'],
    ['project-scoped-team-history-desktop-e2e', 'desktop-history'],
  ] as const) {
    const text = workflow(name);
    const trigger = text.split('\njobs:')[0];
    assert.match(trigger, /ready_for_review/);
    const body = text.split('\n  ' + job + ':\n')[1]?.split(/\n {2}[\w-]+:\n/)[0];
    assert.ok(body, name + ': missing native E2E job');
    assert.ok(body.includes(gate), name + ': must defer Draft');
    assert.doesNotMatch(body, /continue-on-error:\s*true/);
  }
  assert.match(workflow('custom-team-templates-desktop-e2e'), /workflow_dispatch:/);
  assert.match(workflow('project-scoped-team-history-desktop-e2e'), / {2}push:\n {4}branches: \[main\]/);
  assert.match(workflow('project-scoped-team-history-desktop-e2e'), /os: \[ubuntu-latest, windows-latest, macos-latest\]/);
});


test('PR packaged smoke uses fast installer compression while release keeps defaults', () => {
  const source = workflow('electron-packaged-ci');
  const trigger = source.split('\njobs:')[0];
  assert.match(trigger, /^ {2}pull_request:$/m);
  // Nightly and manual runs only add the Intel macOS lanes
  // (docs/ci-qualification.md#intel-macos-lanes); like PR runs they build unsigned
  // TEST bundles. Anything that ships or gates main must not reach this workflow.
  assert.doesNotMatch(trigger, /^ {2}(push|workflow_call|release|merge_group):/m,
    'fast compression must stay limited to unsigned test bundle runs');
  assert.doesNotMatch(source, /gh release|action-gh-release/, 'packaged smoke must never publish a bundle');
  const pack = source.split('      - name: Package unsigned test bundle\n')[1]?.split('\n      - name:')[0] ?? '';
  assert.match(pack, /run: pnpm \$\{\{ matrix\.pack \}\} --publish never .*\$\{\{ matrix\.installer-compression \}\}/);
  assert.match(pack, /needs\.packaged-scope\.outputs\.scope == 'app' && '--dir'/, 'installers still built in full scope');
  const rows = intelPolicyMatrix(source, 'packaged-smoke');
  const option = (platform: string) => {
    const matches = rows.filter(row => row.platform === platform);
    assert.equal(matches.length, 1, platform + ': exactly one packaged row');
    return matches[0]?.['installer-compression'];
  };
  assert.equal(option('linux-x64'),
    '--config.deb.compression=gz --config.rpm.compression=gzip --config.pacman.compression=zstd');
  assert.equal(option('darwin-x64'), '--config.compression=store');
  assert.equal(option('darwin-arm64'), '--config.compression=store');
  assert.equal(option('win32-x64'), undefined);
  assert.equal(option('win32-arm64'), undefined);
  assert.match(source, /- name: Verify Linux deb installer contents\n {8}if: matrix\.os == 'linux'\n {8}run: node \.\/scripts\/electron-builder\/verifyLinuxInstallers\.cjs release\n/);
  const build = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).build;
  for (const section of [build, build.mac, build.dmg, build.linux, build.deb, build.rpm, build.pacman, build.appImage]) {
    assert.equal(section?.compression, undefined, 'release packaging keeps electron-builder default compression');
  }
  for (const name of ['release', 'build-linux-windows-draft', 'publish-carried-release']) {
    assert.doesNotMatch(workflow(name), /compression/, name + ': release path must keep default compression');
  }
});

test('packaged policy selection and result gate free native Linux runner capacity', () => {
  const source = workflow('electron-packaged-ci');
  const scope = jobBody(source, 'packaged-scope');
  const smoke = jobBody(source, 'packaged-smoke');
  const gate = jobBody(source, 'packaged-full-gate');
  // The Intel decision is a reusable workflow whose only job runs on hosted Linux.
  assert.match(workflow('intel-mac-lane-policy'), /\n {2}decide:\n(?: {4}.*\n)*? {4}runs-on: ubuntu-latest\n/);
  assert.doesNotMatch(workflow('intel-mac-lane-policy'), /vars\.CI_LINUX_RUNNER/);
  assert.match(scope, /^ {4}runs-on: ubuntu-latest$/m);
  assert.match(gate, /^ {4}runs-on: ubuntu-latest$/m);
  assert.doesNotMatch(scope + gate, /vars\.CI_LINUX_RUNNER/);
  assert.match(scope, /node --test scripts\/ci\/packaged-ci-policy\.test\.mts/);
  assert.match(scope, /node scripts\/ci\/packaged-ci-cli\.mts classify/);
  assert.match(smoke, /^ {4}runs-on: \$\{\{ matrix\.runner \}\}$/m);
  assert.deepEqual(jobNeeds(smoke), ['packaged-scope', 'intel-policy']);
  assert.match(smoke, /^ {4}if: needs\.packaged-scope\.outputs\.run == 'true' && /m);
  assert.doesNotMatch(smoke, /^ {4}if: .*\b(always|cancelled|failure)\(\)/m);
  // The gate must see a skipped or failed policy/smoke result, then recompute
  // the Intel policy and require exactly the selected platforms.
  assert.deepEqual(jobNeeds(gate), ['packaged-scope', 'intel-policy', 'packaged-smoke']);
  assert.match(gate, /^ {4}if: always\(\) && !cancelled\(\)$/m);
  assert.match(gate, /INTEL_POLICY_RESULT: \$\{\{ needs\.intel-policy\.result \}\}/);
  assert.match(gate, /PACKAGED_PLATFORMS: \$\{\{ needs\.intel-policy\.outputs\.platforms \}\}/);
  assert.match(gate, /node scripts\/ci\/packaged-ci-cli\.mts gate/);
  assert.deepEqual(intelPolicyMatrix(source, 'packaged-smoke').map(row => row.platform),
    ['darwin-arm64', 'darwin-x64', 'win32-x64', 'win32-arm64', 'linux-x64']);
  assert.match(source, /ready_for_review/);
});

test('updater contract-only PR jobs do not reserve native Linux E2E runners', () => {
  for (const [name, job] of [
    ['updater-windows', 'tooling-quality'],
    ['updater-windows-ota', 'tooling-quality'],
    ['updater-linux-packages', 'linux-package-tooling-quality'],
  ] as const) {
    const source = workflow(name);
    const anchor = '\n  ' + job + ':\n';
    const start = source.indexOf(anchor);
    assert.ok(start >= 0, name + ': missing original PR contract check');
    const after = source.slice(start + anchor.length);
    const next = after.search(/\n {2}[a-z][\w-]*:\n/);
    const body = next < 0 ? after : after.slice(0, next);
    assert.match(body, /^ {4}if: github\.event_name == 'pull_request'$/m);
    assert.match(body, /^ {4}runs-on: ubuntu-latest$/m);
    assert.doesNotMatch(body, /vars\.CI_LINUX_RUNNER/);
    assert.match(body, /pnpm typecheck/);
    assert.match(body, /pnpm lint:ci:files/);
    assert.match(source, /workflow_dispatch:/);
    assert.doesNotMatch(body, /continue-on-error:\s*true/);
  }
  for (const name of ['updater-windows', 'updater-windows-ota']) {
    assert.match(workflow(name), / {2}windows-predecessor:/);
  }
  assert.match(workflow('updater-windows-ota'), / {2}windows-ota:/);
  assert.match(workflow('updater-linux-packages'), / {2}native:/);
});

test('updater E2E launch environments disable MCP HTTP for current and legacy builds', () => {
  for (const name of [
    'mac-updater.mts',
    'mac-old-updater.mts',
    'mac-manual-migration.mts',
    'linux-feasibility.mts',
    'linux-ota.mts',
    'linux-packages.mts',
    'windows-ota-profile.mts',
  ]) {
    const source = readFileSync(
      new URL(`../../scripts/e2e/release-updater/${name}`, import.meta.url),
      'utf8'
    );
    assert.match(
      source,
      /AGENT_TEAMS_MCP_HTTP: '0',\r?\n[ \t]*CLAUDE_TEAM_OPENCODE_MCP_HTTP: '0',/,
      `${name} must disable current and predecessor MCP HTTP`
    );
  }
});


test('announcements content check uses hosted runner and retains immutable publication proof', () => {
  const source = workflow('announcements-content');
  const block = source.split('\njobs:')[1];
  assert.ok(block, 'Announcement job graph missing');
  assert.match(block, /^ {2}content-check:$/m);
  assert.match(block, /^ {4}name: announcements-content-check$/m);
  assert.match(block, /^ {4}runs-on: ubuntu-latest$/m);
  assert.doesNotMatch(block, /vars\.CI_LINUX_RUNNER/);
  assert.match(block, /ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/);
  for (const command of [
    'node scripts/announcements/generate.mjs --check --base "$base"',
    'node --test test/features/announcements/publishing/*.test.mjs',
    'node scripts/announcements/generate.mjs',
  ]) {
    assert.ok(block.includes(command), 'Required publication proof missing: ' + command);
  }
  const header = source.split('\njobs:')[0];
  assert.match(header, /\n {2}pull_request:\n/);
  assert.match(header, /\n {2}push:\n {4}branches: \[main\]/);
  assert.match(header, /\n {2}workflow_dispatch:\n/);
  assert.ok(header.includes(canonicalConcurrency),
    'Announcements must retain exact PR and push supersession policy');
});


test('Windows console and Electron profile E2E defer Draft, retain Ready and exact native matrix', () => {
  const files = [
    ['windows-teammate-console-native', ['windows-native', 'windows-electron-console'], true],
    ['electron-dev-profile-cross-platform', ['profile-path-regressions'], false],
  ] as const;
  const requiredGate = "    if: github.event_name != 'pull_request' || github.event.pull_request.draft != true";
  for (const [name, jobs, manual] of files) {
    const source = workflow(name);
    const header = source.split('\njobs:')[0];
    assert.match(header, / {2}pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review\]/);
    assert.match(header, / {2}push:\n {4}branches: \[main\]/);
    assert.equal(header.includes('\n  workflow_dispatch:\n'), manual);
    assert.ok(header.includes(canonicalConcurrency), name + ': existing per-source CI proof changed');
    for (const job of jobs) {
      const anchor = '\n  ' + job + ':\n';
      assert.equal(source.split(anchor).length, 2, name + ': missing exact job');
      const section = source.split(anchor)[1].split(/\n {2}[a-z][\w-]*:\n/)[0];
      assert.ok(section.includes(requiredGate), name + ': Draft must not start ' + job);
      assert.doesNotMatch(section, /continue-on-error:\s*true/);
      assert.match(section, / {4}timeout-minutes: /);
    }
  }
  const win = workflow('windows-teammate-console-native');
  assert.match(win, / {2}windows-electron-console:\n {4}if: [^\n]+\n {4}needs: windows-native\n/);
  assert.equal((win.match(/ {4}runs-on: windows-latest/g) || []).length, 2);
  assert.match(win, /node scripts\/e2e\/windows-product-teammate-console\.mjs/);
  const profile = workflow('electron-dev-profile-cross-platform');
  assert.match(profile, /os: \[ubuntu-latest, windows-latest, macos-latest\]/);
  assert.match(profile, /pnpm exec vitest run --maxWorkers=1/);
});
