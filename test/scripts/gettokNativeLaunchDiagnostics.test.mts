import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fsPromises, { lstat, mkdir, open, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

import {
  captureNativeLaunchAcceptanceFailure,
  captureNativeLaunchDiagnostics,
  launchDialogChecking,
  launchDialogError,
  readLaunchDialog,
  nativeLaunchDiagnostics,
} from '../../scripts/e2e/gettok-native/launchDiagnostics.mts';
import { observeOriginalLaunchReceipt } from '../../scripts/e2e/gettok-native/runtimeDiagnostic.mts';
import { launchOwnedTeam } from '../../scripts/e2e/gettok-native/teamFlow.mts';
import { createNativeFixtureRoot } from '../../scripts/e2e/gettok-native/support.mts';
import { serializedFunction } from '../../scripts/e2e/release-updater/serialized-function.mts';
import { hostTeamRunId } from '../../src/features/agent-backend/contracts/teamRunSelection.ts';
import { hostTeamSelectionKey } from '../../src/features/agent-backend/contracts/teamSelection.ts';

import type { DesktopFixture, Locator, Page } from '../../scripts/e2e/gettok-native/support.mts';
import type { NativeReadinessObservation } from '../../scripts/e2e/gettok-native/readinessDiagnostics.mts';
import type { StatOptions } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';

const team = 'native-gettok-test';
const physicalTeam = 'owned-project-copy';
const runId = '11111111-2222-4333-8444-555555555555';
const secret = 'PRIVATE_PROMPT_CONFIG_AUTH_RECEIPT';
type Api = Record<string, Record<string, (...args: unknown[]) => unknown>>;
const hostTeam = hostTeamSelectionKey('logical-owner');
const hostExecution = hostTeamSelectionKey('project-owner');
const hostRun = hostTeamRunId('project-owner', 'launch', 'roster');

/** The real launch helper must accept through the existing dialog before observing a run. */
type DialogDom = { dialogOpen: boolean; text: string; errorNotice: string | null };
const preparedDialog: DialogDom = { dialogOpen: true, text: 'Launch team', errorNotice: null };
type PublishedLaunchState = {
  currentProvisioningRunIdByTeam: Record<string, string | undefined>;
  currentRuntimeRunIdByTeam: Record<string, string | undefined>;
  provisioningRuns: Record<
    string,
    | {
        runId: string;
        teamName: string;
        state: string;
        configReady?: boolean;
        startedAt?: string;
        updatedAt?: string;
        launchDiagnostics?: unknown;
      }
    | undefined
  >;
};

function hostRenderer(
  api: Api,
  submitError?: Error,
  dialog: DialogDom | (() => DialogDom) = preparedDialog,
  observations?: { dialogs: unknown[]; submissions: number; publications?: unknown[] },
  publication: () => PublishedLaunchState = () => ({
    currentProvisioningRunIdByTeam: { [hostTeam]: hostRun },
    currentRuntimeRunIdByTeam: { [hostTeam]: hostRun },
    provisioningRuns: {
      [hostRun]: {
        runId: hostRun,
        teamName: hostTeam,
        state: 'ready',
        configReady: true,
      },
    },
  }),
  pendingPublication: () => boolean = () => false
): Page {
  let accepted = false;
  // The rendered dialog has one submit button, "Launch team"; a pattern locator resolves to it when it matches.
  const roleName = (name?: string | RegExp): string =>
    name instanceof RegExp && name.test('Launch team') ? 'Launch team' : String(name);
  const locator = (name: string): Locator =>
    ({
      first() {
        return this;
      },
      locator: () => ({ count: async () => 0 }) as unknown as Locator,
      getByRole: (_role: string, options?: { name?: string | RegExp }) =>
        locator(roleName(options?.name)),
      count: async () => 1,
      // A stopped team without a restorable checkpoint: Launch is an ordinary launch.
      getAttribute: (attribute: string) =>
        Promise.resolve(attribute === 'data-host-launch-plan' ? 'fresh' : null),
      isDisabled: async () => false,
      waitFor: async () => undefined,
      click: async () => {
        if (name !== 'Launch team') return;
        if (observations) observations.submissions++;
        if (submitError) throw submitError;
        accepted = true;
      },
    }) as unknown as Locator;
  return {
    getByRole: (_role: string, options?: { name?: string | RegExp }) =>
      locator(roleName(options?.name)),
    evaluate: async (fn: unknown, input?: { section: string; method: string; args: unknown[] }) => {
      if (input) return api[input.section]![input.method]!(...input.args);
      if (typeof fn === 'string' && fn.includes('provisioningRuns')) {
        assert(accepted, 'Readiness must belong to the rendered launch intent');
        if (pendingPublication()) return new Promise<never>(() => undefined);
        let reads = 0;
        const realm = {
          window: {
            __agentTeamsDevStore: {
              getState: () => {
                reads++;
                return publication();
              },
            },
          },
        };
        // Execute the actual projection, including exact-map/entry selection, in a foreign realm.
        // eslint-disable-next-line sonarjs/code-eval
        const value: unknown = runInNewContext(fn, realm, { timeout: 1000 });
        assert.equal(reads, 1, 'Current ownership and progress must come from one atomic snapshot');
        const projected: unknown = JSON.parse(JSON.stringify(value));
        observations?.publications?.push(projected);
        return projected;
      }
      if (typeof fn === 'string' && fn.includes('currentProvisioningRunIdByTeam')) {
        assert(accepted, 'A Host run can only be observed after the rendered launch intent');
        return publication().currentProvisioningRunIdByTeam[hostTeam];
      }
      if (typeof fn === 'string' && fn.includes('errorNoticePresent')) {
        const current = typeof dialog === 'function' ? dialog() : dialog;
        const realm = {
          document: {
            querySelector: () =>
              current.dialogOpen
                ? {
                    innerText: current.text,
                    querySelectorAll: () =>
                      current.errorNotice ? [{ innerText: current.errorNotice }] : [],
                  }
                : null,
          },
        };
        // Exercise the actual renderer projection with private text in the real input channel.
        // eslint-disable-next-line sonarjs/code-eval
        const value: unknown = runInNewContext(fn, realm, { timeout: 1000 });
        const projected: unknown = JSON.parse(JSON.stringify(value));
        observations?.dialogs.push(projected);
        return projected;
      }
      return undefined;
    },
  } as unknown as Page;
}

function renderer(api: Api) {
  const outputs: unknown[] = [];
  const foreignHelper = () => {
    throw new Error('Foreign compiler helper must stay untouched');
  };
  const realm = { window: { electronAPI: api }, __name: foreignHelper };
  const page: Pick<Page, 'evaluate'> = {
    async evaluate<T, A = undefined>(
      fn: ((arg: A) => T | Promise<T>) | string,
      arg?: A
    ): Promise<T> {
      const source =
        typeof fn === 'string' ? fn : `(${serializedFunction(fn)})(${JSON.stringify(arg)})`;
      // Execute only the repository projection in a foreign realm; no Desktop
      // or native process starts, and module closures cannot hide raw output.
      // eslint-disable-next-line sonarjs/code-eval
      const value: unknown = await runInNewContext(source, realm, { timeout: 1000 });
      const projected = value === undefined ? undefined : JSON.parse(JSON.stringify(value));
      outputs.push(projected);
      assert.equal(realm.__name, foreignHelper);
      return projected as T;
    },
  };
  return { page, outputs };
}

function bundle() {
  const identity = { teamName: physicalTeam, runId };
  return {
    ...identity,
    latestPath: secret,
    artifactDirectory: secret,
    manifestPath: secret,
    classification: {
      code: 'opencode_runtime_readiness_timeout',
      confidence: 0.94,
      evidence: [secret],
    },
    bootstrapTransportBreadcrumb: {
      lastTransportStage: secret,
      submitRejected: true,
      retryable: false,
      noStdinWarning: false,
      bootstrapSubmitted: true,
      evidence: [secret],
    },
    files: [
      {
        label: 'launch-failure-artifacts/latest.json',
        path: secret,
        content: JSON.stringify({ ...identity, reason: secret }),
      },
      {
        label: 'launch-failure-artifacts/manifest.json',
        path: secret,
        content: JSON.stringify({
          ...identity,
          progress: { state: 'ready', error: secret },
          config: { apiKey: secret },
          prompt: secret,
          ownerReceipt: secret,
        }),
      },
      { label: 'launch-state.json', path: secret, content: secret },
      { label: `runtime/${secret}.stderr.log`, path: secret, content: secret },
    ],
  };
}

async function finishBudget<T>(t: TestContext, start: () => Promise<T>): Promise<T> {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const pending = start();
  for (const milliseconds of [250, 500, 1000, 1000, 1000, 1250]) {
    await flush();
    t.mock.timers.tick(milliseconds);
  }
  return pending;
}

await test('public exact-run projection accepts the physical project pack and exports only finite facts', async () => {
  const calls: unknown[][] = [];
  const { page, outputs } = renderer({
    teams: {
      getLaunchFailureDiagnostics: (...args) => {
        calls.push(args);
        return bundle();
      },
    },
  });
  const value = await nativeLaunchDiagnostics(page, team, runId);
  assert.deepEqual(value, {
    observation: 'available',
    exactRunMatched: true,
    classification: 'opencode_runtime_readiness_timeout',
    confidence: 0.94,
    submitRejected: true,
    retryable: false,
    noStdinWarning: false,
    bootstrapSubmitted: true,
  });
  assert.deepEqual(calls, [[team, runId]]);
  assert.deepEqual(outputs, [value]);
  assert(!JSON.stringify(outputs).includes(secret));
  assert(!JSON.stringify(outputs).includes(physicalTeam));
  assert(!JSON.stringify(outputs).includes(runId));
});

await test('unknown classifications, invalid confidence and nonboolean flags stay out of evidence', async () => {
  for (const classification of [
    { code: secret, confidence: 0.9 },
    { code: 'provider_auth', confidence: Number.NaN },
    { code: 'provider_auth', confidence: 2 },
  ]) {
    const value = {
      ...bundle(),
      classification,
      bootstrapTransportBreadcrumb: {
        submitRejected: secret,
        retryable: 'false',
        noStdinWarning: 1,
        bootstrapSubmitted: null,
      },
    };
    const { page, outputs } = renderer({ teams: { getLaunchFailureDiagnostics: () => value } });
    const result = await nativeLaunchDiagnostics(page, team, runId);
    assert.equal(result.observation, 'available');
    assert.equal(
      result.classification,
      classification.code === 'provider_auth' ? 'provider_auth' : null
    );
    assert.equal(result.confidence, null);
    assert.equal(result.submitRejected, null);
    assert.equal(result.retryable, null);
    assert.equal(result.noStdinWarning, null);
    assert.equal(result.bootstrapSubmitted, null);
    assert(!JSON.stringify(outputs).includes(secret));
  }
});

for (const scenario of [
  'old_latest',
  'old_manifest',
  'wrong_team',
  'absent_manifest',
  'oversized_manifest',
] as const) {
  await test(`exact-run proof rejects ${scenario} even when the API echoes the requested run`, async (t) => {
    const value = bundle();
    const identity = { teamName: physicalTeam, runId };
    if (scenario === 'old_latest')
      value.files[0]!.content = JSON.stringify({ ...identity, runId: secret });
    if (scenario === 'old_manifest')
      value.files[1]!.content = JSON.stringify({ ...identity, runId: secret });
    if (scenario === 'wrong_team')
      value.files[1]!.content = JSON.stringify({ ...identity, teamName: secret });
    if (scenario === 'absent_manifest') value.files.splice(1, 1);
    if (scenario === 'oversized_manifest') value.files[1]!.content = ' '.repeat(131_073);
    let calls = 0;
    const { page, outputs } = renderer({
      teams: {
        getLaunchFailureDiagnostics: () => {
          calls += 1;
          return value;
        },
      },
    });
    const result = await finishBudget(t, () => nativeLaunchDiagnostics(page, team, runId));
    assert.equal(
      result.observation,
      scenario === 'absent_manifest' || scenario === 'oversized_manifest'
        ? 'missing'
        : 'run_mismatch'
    );
    assert.equal(result.exactRunMatched, false);
    assert.equal(result.classification, null);
    assert(calls >= 1 && calls <= 8);
    assert(!JSON.stringify(outputs).includes(secret));
  });
}

await test('a completed missing-pack read can retry the same accepted run after the writer commits', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const calls: unknown[][] = [];
  const { page } = renderer({
    teams: {
      getLaunchFailureDiagnostics: (...args) => {
        calls.push(args);
        return calls.length === 1 ? { runId, files: [] } : bundle();
      },
    },
  });
  const pending = nativeLaunchDiagnostics(page, team, runId);
  await flush();
  t.mock.timers.tick(250);
  const result = await pending;
  assert.equal(result.observation, 'available');
  assert.equal(result.exactRunMatched, true);
  assert.deepEqual(calls, [
    [team, runId],
    [team, runId],
  ]);
});

await test('one shared five-second deadline stops pending IPC without later reads', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let release: (value: unknown) => void = () => undefined;
  let calls = 0;
  const { page } = renderer({
    teams: {
      getLaunchFailureDiagnostics: () => {
        calls += 1;
        return new Promise((resolve) => {
          release = resolve;
        });
      },
    },
  });
  const pending = nativeLaunchDiagnostics(page, team, runId);
  t.mock.timers.tick(5000);
  const result = await pending;
  assert.equal(result.observation, 'timed_out');
  assert.equal(result.exactRunMatched, false);
  assert.equal(calls, 1);
  release(bundle());
  await flush();
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(calls, 1);
});

await test('public API errors and invalid ownership inputs expose only unavailable', async () => {
  let calls = 0;
  const { page, outputs } = renderer({
    teams: {
      getLaunchFailureDiagnostics: () => {
        calls += 1;
        throw new Error(secret);
      },
    },
  });
  assert.equal((await nativeLaunchDiagnostics(page, team, runId)).observation, 'unavailable');
  assert.equal(
    (await nativeLaunchDiagnostics(page, 'another-team', runId)).observation,
    'unavailable'
  );
  assert.equal((await nativeLaunchDiagnostics(page, team, '')).observation, 'unavailable');
  assert.equal(calls, 1);
  assert(!JSON.stringify(outputs).includes(secret));
});

for (const fault of [
  'none',
  'in-budget-native-readiness',
  'delayed-acceptance',
  'late-native-readiness',
  'competing-status-read',
  'fresh-status-pending',
  'closing-ui-pending',
  'fresh-status-error',
  'fresh-not-ready',
  'fresh-failed',
  'fresh-wrong-run',
  'fresh-wrong-team',
  'fresh-missing-config',
  'owner-changed-after-fresh',
  'provisioning-owner-changed-after-fresh',
  'readiness-evidence-pending',
  'diagnostics-known',
  'diagnostics-empty',
  'diagnostics-invalid',
  'diagnostics-overflow',
  'diagnostics-pending',
  'readiness-pending',
  'prior-run-row',
  'pending-owners',
  'changed-provisioning-run',
  'changed-runtime-run',
  'wrong-progress-run',
  'wrong-progress-team',
  'missing-ready-configuration',
  'failed',
  'cancelled',
  'disconnected',
  'saved-pending',
  'saved-missing',
  'saved-model-changed',
  'bindings-pending',
  'changed-source',
] as const) {
  await test(`accepted launch observes exact UI readiness before configuration: ${fault}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const lead = {
      memberName: 'team-lead',
      gatewayUsageRef: 'original-source',
      managed: { modelId: 'gateway/model' },
      managedModelRoute: 'gateway/model',
    };
    const saved = { model: 'gateway/model', prompt: '', members: [] };
    const calls: string[] = [];
    const stages: string[] = [];
    const evidence: { name: string; value: unknown }[] = [];
    const originalStatusError = new Error('Original fresh status failure');
    const observations = {
      dialogs: [] as unknown[],
      submissions: 0,
      publications: [] as unknown[],
    };
    let savedReads = 0,
      bindingReads = 0,
      runtimeReads = 0,
      statusReads = 0;
    const safeDiagnostic = {
      id: secret,
      memberName: 'metered',
      code: 'spawn_accepted',
      severity: 'warning',
      label: 'opening',
      observedAt: '2026-12-13T03:57:02.454Z',
      detail: secret,
    };
    const privateDiagnostic = {
      memberName: secret,
      code: 'unpublished-code',
      severity: 'debug',
      label: secret,
      observedAt: secret,
      detail: secret,
      arbitrary: secret,
    };
    const rows =
      fault === 'diagnostics-empty'
        ? []
        : fault === 'diagnostics-invalid'
          ? { arbitrary: secret }
          : fault === 'diagnostics-overflow'
            ? Array.from({ length: 17 }, () => safeDiagnostic)
            : [safeDiagnostic, privateDiagnostic, null];
    if (fault === 'diagnostics-overflow')
      Object.defineProperty(rows, 16, {
        get: () => {
          throw new Error('The bounded observer must not inspect row17');
        },
      });
    const expectedRow = {
      memberName: 'metered',
      code: 'spawn_accepted',
      severity: 'warning',
      observedAt: '2026-12-13T03:57:02.454Z',
      reason: 'opening',
    };
    const emptyRow = { memberName: null, code: null, severity: null, observedAt: null, reason: null };
    const expectedDiagnostics = {
      diagnosticOnly: true,
      state:
        fault === 'diagnostics-invalid'
          ? 'invalid'
          : fault.startsWith('diagnostics-')
            ? 'observed'
            : 'absent',
      count:
        fault === 'diagnostics-empty'
          ? 0
          : fault === 'diagnostics-overflow'
            ? 17
            : ['diagnostics-known', 'diagnostics-pending'].includes(fault)
              ? 3
              : null,
      truncated: fault === 'diagnostics-overflow',
      rows:
        fault === 'diagnostics-overflow'
          ? Array.from({ length: 16 }, () => expectedRow)
          : ['diagnostics-known', 'diagnostics-pending'].includes(fault)
            ? [expectedRow, emptyRow, emptyRow]
            : [],
    };
    // The owner completes independently of any observation, after the single read deadline but
    // within the actual-readiness budget. Readers never cause the completion or its publication.
    // The original joined qualification allows 240 seconds even if the Host allows longer.
    const readinessDeadlineMs = 240_000;
    const acceptanceDelayMs = fault === 'delayed-acceptance' ? 30_000 : 0;
    const ownerCompletionMs = fault === 'late-native-readiness' ? 270_000 :
      fault === 'in-budget-native-readiness' || fault === 'delayed-acceptance'
        ? acceptanceDelayMs + 230_000 : 150_000;
    let ownerCompleted = false;
    const otherRun = hostTeamRunId('project-owner', 'another-launch', 'roster');
    const published: PublishedLaunchState = {
      currentProvisioningRunIdByTeam: {
        [hostTeam]: acceptanceDelayMs ? 'pending:launch' : hostRun,
      },
      currentRuntimeRunIdByTeam: { [hostTeam]: acceptanceDelayMs ? undefined : hostRun },
      provisioningRuns: {},
    };
    if (acceptanceDelayMs) {
      setTimeout(() => {
        published.currentProvisioningRunIdByTeam[hostTeam] = hostRun;
        published.currentRuntimeRunIdByTeam[hostTeam] = hostRun;
      }, acceptanceDelayMs);
    }
    const ownerReady = new Promise<void>((resolve) => {
      setTimeout(() => {
        ownerCompleted = true;
        if (fault !== 'readiness-pending') {
          if (fault === 'changed-provisioning-run')
            published.currentProvisioningRunIdByTeam[hostTeam] = otherRun;
          if (fault === 'changed-runtime-run')
            published.currentRuntimeRunIdByTeam[hostTeam] = otherRun;
          if (fault === 'pending-owners') {
            published.currentProvisioningRunIdByTeam[hostTeam] = 'pending:replacement';
            published.currentRuntimeRunIdByTeam[hostTeam] = undefined;
          }
          published.provisioningRuns[fault === 'prior-run-row' ? otherRun : hostRun] = {
            runId: fault === 'wrong-progress-run' || fault === 'prior-run-row' ? otherRun : hostRun,
            teamName: fault === 'wrong-progress-team' ? hostExecution : hostTeam,
            state:
              fault === 'diagnostics-pending'
                ? 'assembling'
                : ['failed', 'cancelled', 'disconnected'].includes(fault)
                  ? fault
                  : 'ready',
            configReady: fault === 'missing-ready-configuration' ? undefined : true,
            startedAt: '2026-12-13T03:54:32.454Z',
            updatedAt: '2026-12-13T03:57:02.454Z',
            ...(fault.startsWith('diagnostics-') ? { launchDiagnostics: rows } : {}),
          };
        }
        resolve();
      }, ownerCompletionMs);
    });
    const page = hostRenderer(
      {
        gatewayProvider: {
          listGatewayBindings: () => {
            calls.push(++bindingReads === 1 ? 'bindings-before' : 'bindings-after');
            if (bindingReads > 1 && fault === 'bindings-pending')
              return new Promise<never>(() => undefined);
            return bindingReads > 1 && fault === 'changed-source'
              ? [{ ...lead, gatewayUsageRef: 'different-source' }]
              : [lead];
          },
        },
        teams: {
          getSavedRequest: async () => {
            calls.push(++savedReads === 1 ? 'saved-before' : 'saved-after');
            if (savedReads === 1) return saved;
            if (fault === 'saved-pending') return new Promise<never>(() => undefined);
            await ownerReady;
            if (fault === 'saved-missing') return null;
            return fault === 'saved-model-changed'
              ? { ...saved, model: 'gateway/another-model' }
              : saved;
          },
          getProvisioningStatus: async (selectedRun) => {
            assert.equal(selectedRun, hostRun);
            calls.push('direct-status');
            statusReads++;
            assert.equal(ownerCompleted, true, 'No fresh Host read competes with pending UI readiness');
            if (fault === 'fresh-status-pending') return new Promise<never>(() => undefined);
            if (fault === 'fresh-status-error') throw originalStatusError;
            await ownerReady;
            if (fault === 'competing-status-read' && statusReads === 1)
              throw new Error('Stale Host launch read');
            if (fault === 'owner-changed-after-fresh')
              published.currentRuntimeRunIdByTeam[hostTeam] = otherRun;
            if (fault === 'provisioning-owner-changed-after-fresh')
              published.currentProvisioningRunIdByTeam[hostTeam] = otherRun;
            return {
              runId: fault === 'fresh-wrong-run' ? otherRun : hostRun,
              teamName: fault === 'fresh-wrong-team' ? hostExecution : hostTeam,
              state:
                fault === 'fresh-not-ready'
                  ? 'assembling'
                  : fault === 'fresh-failed'
                    ? 'failed'
                    : 'ready',
              configReady: fault === 'fresh-missing-config' ? undefined : true,
            };
          },
          getProjectContextView: () => {
            calls.push('context');
            return { mode: 'per_project', state: 'ready', executionTeamName: hostExecution };
          },
          getTeamAgentRuntime: () => {
            calls.push(++runtimeReads === 1 ? 'previous-runtime' : 'runtime');
            return runtimeReads === 1
              ? { members: {} }
              : {
                  teamName: hostExecution,
                  runId: hostRun,
                  members: {
                    'team-lead': {
                      providerId: 'opencode',
                      runtimeModel: 'gateway/model',
                      alive: true,
                      runtimeGeneration: 'current-generation',
                    },
                  },
                };
          },
          getLaunchFailureDiagnostics: (...args) => {
            assert.deepEqual(args, [hostTeam, hostRun]);
            calls.push('diagnostic');
            return {
              teamName: hostTeam,
              runId: hostRun,
              source: 'captured-host',
              observations: [],
              files: [],
            };
          },
        },
      },
      undefined,
      preparedDialog,
      observations,
      () => {
        calls.push(ownerCompleted ? 'ui-ready-publication' : 'ui-pending-publication');
        return published;
      },
      () => fault === 'closing-ui-pending' && statusReads > 0
    );
    const desktop = {
      page,
      dirs: { sandbox: '/TEST-owned-project' },
      evidence: async (name: string, value: unknown) => {
        evidence.push({ name, value });
        if (fault === 'readiness-evidence-pending' && name === 'runtime-progress.json')
          await new Promise<never>(() => undefined);
      },
    } as unknown as DesktopFixture;
    let settled = false;
    const pending = launchOwnedTeam(desktop, hostTeam, 'saved-draft', 'gettok', (stage) =>
      stages.push(stage)
    ).then(
      (execution) => {
        settled = true;
        return { execution, error: undefined };
      },
      (error: unknown) => {
        settled = true;
        return { execution: undefined, error };
      }
    );
    await flush();
    if (acceptanceDelayMs) {
      assert(!stages.includes('wait-native-readiness'));
      t.mock.timers.tick(acceptanceDelayMs);
      await flush();
      assert(stages.includes('wait-native-readiness'));
    }
    t.mock.timers.tick(Math.min(ownerCompletionMs - acceptanceDelayMs, readinessDeadlineMs) - 1);
    await flush();
    assert.equal(
      settled ? await pending : undefined,
      undefined,
      'An accepted run must wait for independent owner readiness, not fail on an early roster read'
    );
    t.mock.timers.tick(1);
    await flush();
    // A store observation keeps the existing polling cadence after the independent publication.
    if (fault !== 'late-native-readiness') {
      t.mock.timers.tick(2_000);
      await flush();
    }
    const noReadyPublication = [
      'late-native-readiness',
      'readiness-pending',
      'fresh-status-pending',
      'closing-ui-pending',
      'fresh-not-ready',
      'prior-run-row',
      'pending-owners',
      'diagnostics-pending',
    ].includes(fault);
    if (fault === 'late-native-readiness') {
      assert.equal(Date.now(), 1000 + readinessDeadlineMs);
      assert.equal(ownerCompleted, false, 'The owner must not publish before the qualification expires');
    } else if (noReadyPublication || fault === 'saved-pending' || fault === 'bindings-pending') {
      const remaining = noReadyPublication
        ? 1000 + readinessDeadlineMs - Date.now()
        : fault === 'bindings-pending'
          ? 30_000
          : 120_000;
      t.mock.timers.tick(remaining - 1);
      await flush();
      assert.equal(settled, false, 'An unresolved read retains its original full phase deadline');
      t.mock.timers.tick(1);
      await flush();
    } else if (fault === 'competing-status-read' && !settled) {
      t.mock.timers.tick(2_000);
      await flush();
    } else if (fault === 'readiness-evidence-pending') {
      assert.equal(statusReads, 1, 'The readiness decision precedes optional evidence');
      t.mock.timers.tick(4_999);
      await flush();
      assert.equal(settled, false);
      t.mock.timers.tick(1);
      await flush();
    }
    assert.equal(settled, true, 'The launch helper must settle within its existing read deadlines');
    const result = await pending;
    assert.equal(observations.submissions, 1, 'Only the original UI Launch is submitted');
    if (
      [
        'none',
        'in-budget-native-readiness',
        'delayed-acceptance',
        'competing-status-read',
        'readiness-evidence-pending',
        'diagnostics-known',
        'diagnostics-empty',
        'diagnostics-invalid',
        'diagnostics-overflow',
      ].includes(fault)
    ) {
      assert.equal(result.error, undefined);
      assert.equal(result.execution, hostExecution);
      assert(
        Date.now() >= 1000 + ownerCompletionMs &&
          Date.now() <=
            1000 + ownerCompletionMs +
              (fault === 'readiness-evidence-pending'
                ? 7_000
                : fault === 'competing-status-read'
                  ? 4_000
                  : 2_000)
      );
      for (const call of [
        'ui-ready-publication',
        'direct-status',
        'saved-after',
        'bindings-after',
        'context',
      ])
        assert(calls.includes(call), `The launch path must include ${call}`);
      assert(calls.indexOf('ui-ready-publication') < calls.indexOf('direct-status'));
      assert(calls.lastIndexOf('direct-status') < calls.indexOf('saved-after'));
      assert(calls.indexOf('saved-after') < calls.indexOf('context'));
      assert(calls.indexOf('bindings-after') < calls.indexOf('context'));
      assert.equal(
        runtimeReads,
        2,
        'Original previous-runtime and qualified live-runtime reads remain'
      );
      for (const stage of [
        'wait-native-readiness',
        'verify-ready-launch-configuration',
        'wait-project-context',
      ])
        assert(stages.includes(stage), `The launch path must report ${stage}`);
      assert(
        stages.indexOf('wait-native-readiness') <
          stages.indexOf('verify-ready-launch-configuration')
      );
      assert(
        stages.indexOf('verify-ready-launch-configuration') < stages.indexOf('wait-project-context')
      );
      assert.deepEqual(
        evidence.filter((row) => row.name === 'runtime-first-launch.json').map((row) => row.value),
        [
          {
            mode: 'saved-draft',
            stage: 'request',
            leadBindingPresent: true,
            leadModelMatchesSelection: true,
            leadModelMatchesRoute: true,
          },
          { mode: 'saved-draft', stage: 'launch-plan', plan: 'fresh' },
          {
            mode: 'saved-draft',
            stage: 'ready-configuration',
            leadBindingPresent: true,
            sameLeadSource: true,
            leadModelMatchesSelection: true,
            leadModelMatchesRoute: true,
          },
        ]
      );
      const progress = evidence.find((row) => row.name === 'runtime-progress.json')?.value;
      assert(progress && typeof progress === 'object' && 'readinessReadObservation' in progress);
      const { readinessReadObservation: observation, ...publication } = progress;
      assert(observation);
      assert.deepEqual(publication, {
        source: 'published-ui',
        runId: hostRun,
        teamName: hostTeam,
        state: 'ready',
        configReady: true,
        startedAt: '2026-12-13T03:54:32.454Z',
        updatedAt: '2026-12-13T03:57:02.454Z',
        launchDiagnosticObservation: expectedDiagnostics,
        freshHostReadiness: {
          runId: hostRun,
          teamName: hostTeam,
          state: 'ready',
          configReady: true,
        },
      });
    } else {
      assert.equal(
        result.execution,
        undefined,
        'The caller cannot start paid turns before all launch checks'
      );
      assert(result.error instanceof Error);
      if (fault === 'fresh-status-error') assert.equal(result.error, originalStatusError);
      else if (!noReadyPublication && fault !== 'saved-pending' && fault !== 'bindings-pending')
        assert.equal(result.error.name, 'AssertionError');
      else
        assert.equal(
          result.error.message,
          `Timed out: ${
            noReadyPublication
              ? 'actual native team readiness'
              : fault === 'saved-pending'
                ? 'ready launch saved request'
                : 'gatewayProvider.listGatewayBindings'
          }`
        );
      assert(!calls.includes('context'));
      assert(!calls.includes('runtime'));
      assert.equal(calls.filter((call) => call === 'diagnostic').length, 1);
      if (
        ![
          'saved-pending',
          'saved-missing',
          'saved-model-changed',
          'bindings-pending',
          'changed-source',
        ].includes(fault)
      )
        assert.equal(savedReads, 1);
    }
    if (fault.startsWith('diagnostics-')) {
      const progress = evidence.find((row) => row.name === 'runtime-progress.json')?.value;
      assert(progress && typeof progress === 'object' && 'launchDiagnosticObservation' in progress);
      assert.deepEqual(progress.launchDiagnosticObservation, expectedDiagnostics);
      assert(JSON.stringify(progress.launchDiagnosticObservation).length <= 8192);
    }
    assert(!JSON.stringify(observations.publications).includes(secret));
    const withoutReadyUi = [
      'late-native-readiness',
      'readiness-pending',
      'prior-run-row',
      'pending-owners',
      'diagnostics-pending',
      'changed-provisioning-run',
      'changed-runtime-run',
      'wrong-progress-run',
      'wrong-progress-team',
      'missing-ready-configuration',
      'failed',
      'cancelled',
      'disconnected',
    ].includes(fault);
    assert.equal(statusReads === 0, withoutReadyUi);
    if (fault === 'competing-status-read') assert.equal(statusReads, 2);
    const captured = evidence.find((row) => row.name === 'runtime-progress.json')?.value ??
      evidence.find((row) => row.name === 'launch-failure-diagnostics.json')?.value;
    assert(captured && typeof captured === 'object' && 'readinessReadObservation' in captured);
    const readObservation = captured.readinessReadObservation as NativeReadinessObservation;
    assert.equal(readObservation.diagnosticOnly, true);
    assert.deepEqual(readObservation.phases.map((row) => row.phase), [
      'ui-progress-read', 'fresh-host-status', 'closing-ui-progress',
    ]);
    assert(Object.isFrozen(readObservation));
    assert(readObservation.phases.every((row) => Object.isFrozen(row)));
    assert.equal(readObservation.staleStatusReads, fault === 'competing-status-read' ? 1 : 0);
    const fresh = readObservation.phases[1];
    const closing = readObservation.phases[2];
    assert.equal(fresh?.calls, statusReads, 'Observation must not issue another fresh read');
    if (fault === 'fresh-status-pending') {
      assert.equal(fresh?.pending, 1);
      assert.equal(fresh?.lastResult, 'pending');
      assert.equal(closing?.calls, 0);
    }
    if (fault === 'closing-ui-pending') {
      assert.equal(fresh?.returned, 1);
      assert.equal(closing?.pending, 1);
      assert.equal(closing?.lastResult, 'pending');
    }
    if (fault === 'competing-status-read') {
      assert.equal(fresh?.rejected, 1);
      assert.equal(fresh?.returned, 1);
    }
    if (fault === 'fresh-status-error') assert.equal(fresh?.rejected, 1);
    assert(!JSON.stringify(readObservation).includes(secret));
    assert(observations.publications.length > 0, 'The actual UI projection is exercised');
  });
}

await test('legacy launch diagnostic retains a bounded timed-out classification', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const evidence: { name: string; value: unknown }[] = [];
  const desktop = {
    dirs: {},
    page: { evaluate: () => new Promise<never>(() => undefined) },
    evidence: async (name: string, value: unknown) => { evidence.push({ name, value }); },
  } as unknown as DesktopFixture;
  const pending = captureNativeLaunchDiagnostics(desktop, team, runId);
  await flush();
  t.mock.timers.tick(5000);
  await pending;
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0]?.name, 'launch-failure-diagnostics.json');
  assert.equal((evidence[0]?.value as { observation: string }).observation, 'timed_out');
});

for (const delayed of ['durable read', 'durable write', 'classification write']) {
  await test(`failed Host diagnostics bound a delayed ${delayed}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const gate = Promise.withResolvers<void>();
    const calls: unknown[][] = [];
    const writes: { name: string; value: unknown }[] = [];
    const observedAt: number[] = [];
    let settled = false;
    const page = hostRenderer({
      teams: {
        getLaunchFailureDiagnostics: (...args) => {
          calls.push(args);
          throw new Error(delayed === 'durable read' ? `Timed out: ${secret}` : secret);
        },
      },
    });
    const desktop = {
      page,
      dirs: { data: '/owned-fixture/data' },
      evidence: async (name: string, value: unknown, deadline?: number) => {
        assert.equal(deadline,
          name === 'runtime-launch-owner-after-failure.json' && delayed === 'classification write'
            ? 11_000 : 6_000,
          'Each bounded publication receives its original absolute deadline');
        writes.push({ name, value });
        if (
          (delayed === 'durable write' && name === 'runtime-launch-owner-after-failure.json') ||
          (delayed === 'classification write' && name === 'launch-failure-diagnostics.json')
        )
          await gate.promise;
      },
    } as Parameters<typeof captureNativeLaunchDiagnostics>[0];
    const pending = captureNativeLaunchDiagnostics(desktop, hostTeam, hostRun, async (data, run) => {
      observedAt.push(Date.now());
      assert.equal(data, desktop.dirs.data);
      assert.equal(run, hostRun);
      if (delayed === 'durable read') await gate.promise;
      return {
        diagnosticOnly: true,
        correlation: 'original-run-durable-snapshot',
        capturedAt: new Date().toISOString(),
        code: 'original_receipt_missing' as const,
        record: null,
      };
    }).then(() => {
      settled = true;
    });
    try {
      await flush();
      assert.deepEqual(
        writes[0],
        {
          name: 'launch-failure-diagnostics.json',
          value: {
            source: 'captured-host',
            teamName: hostTeam,
            runId: hostRun,
            observation: delayed === 'durable read' ? 'timed_out' : 'unavailable',
          },
        },
        'Retain the original classification before attempting the durable fallback'
      );
      t.mock.timers.tick(4999);
      await flush();
      assert.equal(settled, false);
      if (delayed === 'classification write')
        assert.deepEqual(observedAt, [], 'The durable read must wait for the classification write');
      t.mock.timers.tick(1);
      await flush();
      if (delayed === 'classification write')
        assert.deepEqual(
          observedAt,
          [6000],
          'The durable read starts after the classification deadline'
        );
      assert.equal(settled, true, 'A delayed diagnostic must not hold the original launch failure');
      const expectedWrites = delayed === 'durable read' ? 1 : 2;
      assert.equal(writes.length, expectedWrites);
      gate.resolve();
      await flush();
      assert.equal(writes.length, expectedWrites, 'No durable write begins after a late read');
      assert.deepEqual(calls, [[hostTeam, hostRun]], 'No additional Host request is introduced');
      assert(!JSON.stringify(writes).includes(secret));
    } finally {
      gate.resolve();
      await pending;
    }
  });
}

for (const writeFails of [false, true]) {
  await test(`accepted launch keeps its original failure after ready progress; diagnostic write fails=${writeFails}`, async () => {
    const original = new Error(secret);
    const evidence: { name: string; value: unknown }[] = [];
    const calls: unknown[][] = [];
    const lead = {
      memberName: 'team-lead',
      gatewayUsageRef: 'owned-lead',
      managed: { modelId: 'gateway/model' },
      managedModelRoute: 'gateway/model',
    };
    let runtimeReads = 0;
    const page = hostRenderer({
      gatewayProvider: { listGatewayBindings: () => [lead] },
      teams: {
        getSavedRequest: () => ({ model: 'gateway/model', prompt: '', members: [] }),
        getProvisioningStatus: () => ({
          runId: hostRun,
          teamName: hostTeam,
          state: 'ready',
          configReady: true,
        }),
        getProjectContextView: () => ({
          mode: 'per_project',
          state: 'ready',
          executionTeamName: hostExecution,
        }),
        getTeamAgentRuntime: () => {
          if (runtimeReads++ === 0) return { members: {} };
          throw original;
        },
        getLaunchFailureDiagnostics: (...args) => {
          calls.push(args);
          return {
            teamName: hostTeam,
            runId: hostRun,
            source: 'captured-host',
            observations: [],
            files: [],
          };
        },
      },
    });
    const desktop = {
      page,
      dirs: { sandbox: '/TEST-owned-project' },
      evidence: async (name: string, value: unknown) => {
        if (name === 'launch-failure-diagnostics.json' && writeFails)
          throw new Error('private disk error');
        evidence.push({ name, value });
      },
    } as unknown as DesktopFixture;
    await assert.rejects(
      () => launchOwnedTeam(desktop, hostTeam, 'saved-draft'),
      (error) => error === original
    );
    assert.deepEqual(calls, [[hostTeam, hostRun]]);
    assert(evidence.some((row) => row.name === 'runtime-progress.json'));
    const diagnostic = evidence.find((row) => row.name === 'launch-failure-diagnostics.json');
    assert.equal(Boolean(diagnostic), !writeFails);
    assert(!JSON.stringify(diagnostic ?? null).includes(secret));
  });
}

await test(
  'accepted launch preserves its failure when the durable original stores ready',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const root = await createNativeFixtureRoot(os.tmpdir());
    const data = path.join(root, 'data');
    const backend = path.join(root, 'user-data', 'agent-backend');
    const store = path.join(backend, 'host', 'store');
    const journal = path.join(store, 'teams', 'original-project', '.host-owner', 'launches');
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    const scope = {
      projectId: 'local',
      workspaceId: 'local',
      teamId: 'physical-team',
      runId: 'source-run',
      memberId: 'user',
      generation: '1',
    };
    const binding = {
      backendId: 'desktop-host',
      teamId: scope.teamId,
      runId: 'launch',
      memberId: 'original-lead',
      generation: '1',
    };
    const definition = {
      launchId: 'launch',
      rosterRevision: 'roster',
      rosterScope: scope,
      capture: { members: [{ memberId: binding.memberId, name: 'team-lead', settings: secret }] },
      members: [{ memberId: binding.memberId, binding }],
    };
    try {
      await mkdir(data, { mode: 0o700 });
      await mkdir(path.join(backend, 'bindings'), { recursive: true, mode: 0o700 });
      await mkdir(journal, { recursive: true, mode: 0o700 });
      await writeFile(
        path.join(backend, 'bindings', hash('project-owner') + '.json'),
        JSON.stringify({
          schemaVersion: 1,
          handleId: 'project-owner',
          owner: { ownerId: 'desktop-host', storageRoot: store },
          scope,
        }),
        { mode: 0o600 }
      );
      await writeFile(
        path.join(journal, hash(JSON.stringify('launch')) + '.json'),
        JSON.stringify({
          schemaVersion: 1,
          definition,
          fingerprint: hash(JSON.stringify(definition)),
          startCommandId: 'original-start',
          sourceRosterRevision: 'roster',
          startedAtMs: 1,
          members: [
            {
              memberId: binding.memberId,
              currentAttemptId: 'original-attempt',
              attempts: [
                {
                  attemptId: 'original-attempt',
                  hostIncarnation: 'original-host',
                  everReady: true,
                  controlAvailable: true,
                  status: 'ready',
                  reason: 'context-applied',
                  claimed: true,
                  noAllocation: false,
                  nativeReady: true,
                  contextApplied: true,
                  usable: true,
                  startedAtMs: 1,
                  deadlineMs: 1000,
                  privateError: secret,
                },
              ],
            },
          ],
        }),
        { mode: 0o600 }
      );
      const original = new Error(secret);
      const evidence: { name: string; value: unknown }[] = [];
      const calls: unknown[][] = [];
      const lead = {
        memberName: 'team-lead',
        gatewayUsageRef: 'owned-lead',
        managed: { modelId: 'gateway/model' },
        managedModelRoute: 'gateway/model',
      };
      let runtimeReads = 0;
      const page = hostRenderer({
        gatewayProvider: { listGatewayBindings: () => [lead] },
        teams: {
          getSavedRequest: () => ({ model: 'gateway/model', prompt: '', members: [] }),
          getProvisioningStatus: (...args) => {
            calls.push(args);
            return {
              runId: hostRun,
              teamName: hostTeam,
              state: 'ready',
              configReady: true,
            };
          },
          getProjectContextView: () => ({
            mode: 'per_project',
            state: 'ready',
            executionTeamName: hostExecution,
          }),
          getTeamAgentRuntime: () => {
            if (runtimeReads++ === 0) return { members: {} };
            throw original;
          },
          getLaunchFailureDiagnostics: (...args) => {
            calls.push(args);
            throw new Error(secret);
          },
        },
      });
      const desktop = {
        page,
        dirs: { sandbox: '/TEST-owned-project', data },
        evidence: async (name: string, value: unknown) => {
          evidence.push({ name, value });
        },
      } as unknown as DesktopFixture;
      await assert.rejects(
        () => launchOwnedTeam(desktop, hostTeam, 'saved-draft'),
        (error) => error === original
      );
      assert.deepEqual(
        calls,
        [[hostRun], [hostTeam, hostRun]],
        'No additional Host status or control request'
      );
      const retained = evidence.find(
        (row) => row.name === 'runtime-launch-owner-after-failure.json'
      )?.value as
        | {
            runId: string;
            observation: {
              diagnosticOnly: boolean;
              code: string;
              record: { members: { storedStatus: string }[] };
            };
          }
        | undefined;
      assert(
        retained,
        'Retain durable owner facts when the original composite diagnostic is unavailable'
      );
      assert.equal(retained.runId, hostRun);
      assert.equal(retained.observation.diagnosticOnly, true);
      assert.equal(retained.observation.code, 'observed');
      assert.equal(retained.observation.record.members[0]?.storedStatus, 'ready');
      assert(!JSON.stringify(retained).includes(secret));
      assert(!JSON.stringify(retained).includes(root));
      for (const elapsed of [4999, 5000]) {
        await t.test(`binding read EIO settles after ${elapsed}ms`, async (t) => {
          const bindingFile = path.join(backend, 'bindings', hash('project-owner') + '.json');
          const inode = (await lstat(bindingFile)).ino;
          const sample = await open(bindingFile, 'r');
          const prototype: Pick<FileHandle, 'stat'> = Object.getPrototypeOf(sample);
          await sample.close();
          const stat = prototype.stat;
          let failedDescriptor: (() => number) | undefined;
          let lateStats = 0;
          t.mock.timers.enable({ apis: ['Date'], now: 1000 });
          t.mock.method(prototype, 'stat', async function (this: FileHandle, options?: StatOptions) {
            if (Date.now() >= 6000) lateStats++;
            const value = await stat.call(this, options);
            if (value.ino === inode) {
              failedDescriptor = () => this.fd;
              t.mock.timers.tick(elapsed);
              throw Object.assign(new Error(secret), { code: 'EIO' });
            }
            return value;
          });
          const result = await observeOriginalLaunchReceipt(data, hostRun, 6000);
          assert.equal(result.code, elapsed < 5000 ? 'operation_failed' : 'observation_deadline');
          assert.equal(result.record, null);
          assert.equal(failedDescriptor?.(), -1, 'A rejecting operation still releases its handle');
          assert.equal(lateStats, 0, 'A rejected operation cannot start another read after expiry');
          assert(!JSON.stringify(result).includes(secret));
          assert(!JSON.stringify(result).includes(root));
        });
      }
      await t.test(
        'late binding read closes its handle without starting another durable read',
        async (t) => {
          const bindingFile = path.join(backend, 'bindings', hash('project-owner') + '.json');
          const inode = (await lstat(bindingFile)).ino;
          const sample = await open(bindingFile, 'r');
          const prototype: Pick<FileHandle, 'stat'> = Object.getPrototypeOf(sample);
          await sample.close();
          const stat = prototype.stat;
          const gate = Promise.withResolvers<void>();
          const entered = Promise.withResolvers<void>();
          let observed: ReturnType<typeof observeOriginalLaunchReceipt> | undefined;
          let bindingDescriptor: (() => number) | undefined;
          let bindingStats = 0;
          let lateStats = 0;
          let expired = false;
          const pathStat = fsPromises.lstat;
          t.mock.method(fsPromises, 'lstat', (...args: Parameters<typeof pathStat>) => {
            if (expired) lateStats++;
            return Reflect.apply(pathStat, fsPromises, args);
          });
          syncBuiltinESMExports();
          t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
          t.mock.method(
            prototype,
            'stat',
            async function (this: FileHandle, options?: StatOptions) {
              if (expired) lateStats++;
              const value = await stat.call(this, options);
              if (value.ino === inode) {
                bindingDescriptor = () => this.fd;
                if (++bindingStats === 2) {
                  entered.resolve();
                  await gate.promise;
                }
              }
              return value;
            }
          );
          evidence.length = 0;
          calls.length = 0;
          const pending = captureNativeLaunchDiagnostics(desktop, hostTeam, hostRun, (...args) => {
            observed = observeOriginalLaunchReceipt(...args);
            return observed;
          }).then(() => {
            throw original;
          });
          let failureSettled = false;
          const failure = assert.rejects(pending, (error) => error === original).then(() => {
            failureSettled = true;
          });
          try {
            await Promise.race([
              entered.promise,
              failure.then(() => assert.fail('Capture settled before the delayed binding read')),
            ]);
            t.mock.timers.tick(5000);
            await flush();
            assert.equal(failureSettled, true, 'Expiry releases capture before the binding stat settles');
            await failure;
            assert.equal(evidence.length, 1, 'The original failure classification is retained');
            assert.equal(evidence[0]?.name, 'launch-failure-diagnostics.json');
            expired = true;
            t.mock.timers.setTime(1000);
            gate.resolve();
            const result = await observed!;
            assert.equal(
              bindingDescriptor?.(),
              -1,
              'The handle opened before expiry must still close'
            );
            assert.equal(
              lateStats,
              0,
              'No launch receipt may be opened after the binding read expires'
            );
            assert.equal(result.code, 'observation_deadline');
            assert.equal(
              evidence.length,
              1,
              'The expired observer must not start an artifact write'
            );
            assert.deepEqual(calls, [[hostTeam, hostRun]]);
          } finally {
            gate.resolve();
            try {
              await Promise.allSettled([failure, observed]);
            } finally {
              t.mock.restoreAll();
              syncBuiltinESMExports();
            }
          }
        }
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

await test('a rejected launch before acceptance does not query another latest pack', async () => {
  const original = new Error(secret);
  let reads = 0;
  const page = hostRenderer(
    {
      gatewayProvider: {
        listGatewayBindings: () => [
          {
            memberName: 'team-lead',
            managed: { modelId: 'gateway/model' },
            managedModelRoute: 'gateway/model',
          },
        ],
      },
      teams: {
        getSavedRequest: () => ({ model: 'gateway/model', prompt: '', members: [] }),
        getTeamAgentRuntime: () => ({ members: {} }),
        getLaunchFailureDiagnostics: () => {
          reads += 1;
          return bundle();
        },
      },
    },
    original
  );
  const desktop = {
    page,
    dirs: { sandbox: '/TEST-owned-project' },
    evidence: async () => undefined,
  } as unknown as DesktopFixture;
  await assert.rejects(
    () => launchOwnedTeam(desktop, hostTeam, 'saved-draft'),
    (error) => error === original
  );
  assert.equal(reads, 0);
});

for (const status of ['Checking models', 'Runtime environment is not available - launch is blocked']) {
  await test('the original dialog observation classifies a long footer without exporting private text: ' + status, async () => {
    const privateValues = [secret, hostTeam, hostExecution, hostRun];
    const prefix = 'Participant '.repeat(200) + privateValues.join(' ');
    const observations = { dialogs: [] as unknown[], submissions: 0 };
    const page = hostRenderer({}, undefined,
      { dialogOpen: true, text: prefix + ' ' + status, errorNotice: null }, observations);
    const ui = await readLaunchDialog(page);
    const checking = status === 'Checking models';
    assert.deepEqual(ui, {
      dialogOpen: true, checking, errorNoticePresent: false,
      failure: checking ? null : 'blocked',
    });
    assert.equal(launchDialogChecking(ui), checking);
    assert.equal(launchDialogError(ui), checking ? null : 'blocked');
    assert.equal(observations.dialogs.length, 1);
    assert.equal(observations.submissions, 0);
    for (const value of privateValues)
      assert(!JSON.stringify({ ui, observed: observations.dialogs }).includes(value));
  });
}

for (const [clearsBeforeExpiry, exactBoundary] of [
  [false, true],
  [false, false],
  [true, true],
  [true, false],
] as const) {
  const name = clearsBeforeExpiry
    ? 'an error-free checking read restarts the full Launch failure grace without exporting private text'
    : 'a failed model check fails before Launch without exporting private dialog text';
  await test(name + (exactBoundary ? ' at the exact boundary' : ' just before the boundary'), async (t) => {
    const privateValues = [secret, hostTeam, hostExecution, hostRun];
    const failure =
      'Runtime environment is not available - launch is blocked ' + privateValues.join(' ');
    const evidence: { name: string; value: unknown }[] = [];
    const observations = { dialogs: [] as unknown[], submissions: 0 };
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const failureStartedOffset = clearsBeforeExpiry ? 60_399 : 0;
    const boundary = failureStartedOffset + 60_000;
    const offsets = clearsBeforeExpiry ? [0, 59_999, 60_199, 60_399] : [0];
    // Separate cases retain the exact boundary and the millisecond just before it,
    // while consecutive reads respect the existing 200 ms minimum pause.
    if (exactBoundary) offsets.push(boundary, boundary);
    else offsets.push(boundary - 1, boundary + 199, boundary + 199);
    // The final repeated timestamp is the existing failure-evidence read.
    let reads = 0;
    const page = hostRenderer(
      {
        gatewayProvider: {
          listGatewayBindings: () => [
            {
              memberName: 'team-lead',
              managed: { modelId: 'gateway/model' },
              managedModelRoute: 'gateway/model',
            },
          ],
        },
        teams: {
          getSavedRequest: () => ({ model: 'gateway/model', prompt: '', members: [] }),
          getTeamAgentRuntime: () => ({ members: {} }),
        },
      },
      new Error('Launch must not be clicked after a failed model check'),
      () => {
        const index = reads++, offset = offsets[index];
        assert.ok(offset !== undefined, 'The dialog must settle within the bounded unit observations');
        assert.equal(observations.submissions, 0);
        assert.equal(Date.now(), 1000 + offset, 'The fixture clock advances before each read');
        return { dialogOpen: true, errorNotice: null,
          text: clearsBeforeExpiry && index === 2
            ? 'Checking providers... ' + privateValues.join(' ') : failure };
      },
      observations
    );
    const desktop = {
      page,
      dirs: { sandbox: '/TEST-owned-project' },
      evidence: async (name: string, value: unknown) => {
        evidence.push({ name, value });
      },
    } as unknown as DesktopFixture;
    let rejection: unknown;
    let settled = false;
    const pending = assert.rejects(
      launchOwnedTeam(desktop, hostTeam, 'saved-draft').finally(() => { settled = true; }),
      (error) => {
        rejection = error;
        return error instanceof Error &&
          error.message === 'The Launch dialog reported a failure before launch (blocked).';
      }
    );
    await flush();
    assert.equal(reads, 1);
    for (const offset of offsets.slice(1, -1)) {
      const advance = 1000 + offset - Date.now();
      assert(advance >= 200, 'Every next observation respects the original poll pause');
      t.mock.timers.tick(advance);
      await flush();
      if (offset < boundary)
        assert.equal(settled, false, 'A full grace interval is required after the latest failure');
    }
    assert.equal(settled, true, 'The finite boundary observations must settle the launch');
    await pending;
    const captured = evidence.find((row) => row.name === 'launch-dialog-prepare-error.json');
    assert.deepEqual((captured?.value as { dialog?: unknown } | undefined)?.dialog, {
      dialogOpen: true,
      checking: false,
      errorNoticePresent: false,
      failure: 'blocked',
    });
    assert(!evidence.some((row) => row.name === 'launch-dialog-prepare-timeout.json'));
    assert.equal(observations.submissions, 0);
    assert.equal(reads, offsets.length);
    assert.equal(Date.now() - 1000 - failureStartedOffset, exactBoundary ? 60_000 : 60_199);
    assert.equal(observations.dialogs.length, offsets.length, 'bounded polls and one failure evidence read');
    assert.deepEqual(observations.dialogs, offsets.map((_, index) => ({
      dialogOpen: true, checking: clearsBeforeExpiry && index === 2, errorNoticePresent: false,
      failure: clearsBeforeExpiry && index === 2 ? null : 'blocked',
    })));
    const exported = JSON.stringify({ evidence, returned: observations.dialogs,
      thrown: rejection instanceof Error ? rejection.message : rejection });
    for (const value of privateValues) assert(!exported.includes(value));
  });
}

await test('dialog checking still waits before exactly one Launch click without exporting private text', async () => {
  const privateValues = [secret, hostTeam, hostExecution, hostRun];
  const original = new Error('TEST original submit boundary');
  const observations = { dialogs: [] as unknown[], submissions: 0 };
  const evidence: unknown[] = [];
  let reads = 0;
  const page = hostRenderer({
    gatewayProvider: { listGatewayBindings: () => [{ memberName: 'team-lead',
      managed: { modelId: 'gateway/model' }, managedModelRoute: 'gateway/model' }] },
    teams: { getSavedRequest: () => ({ model: 'gateway/model', prompt: '', members: [] }),
      getTeamAgentRuntime: () => ({ members: {} }) },
  }, original, () => ++reads < 3
    ? { dialogOpen: true, text: 'Checking providers... ' + privateValues.join(' '), errorNotice: null }
    : preparedDialog, observations);
  const desktop = { page, dirs: { sandbox: '/TEST-owned-project' },
    evidence: async (_name: string, value: unknown) => { evidence.push(value); },
  } as unknown as DesktopFixture;
  await assert.rejects(() => launchOwnedTeam(desktop, hostTeam, 'saved-draft'), error => error === original);
  assert.equal(reads, 3);
  assert.equal(observations.submissions, 1);
  assert.deepEqual(observations.dialogs, [
    { dialogOpen: true, checking: true, errorNoticePresent: false, failure: null },
    { dialogOpen: true, checking: true, errorNoticePresent: false, failure: null },
    { dialogOpen: true, checking: false, errorNoticePresent: false, failure: null },
  ]);
  const exported = JSON.stringify({ evidence, returned: observations.dialogs, thrown: original.message });
  for (const value of privateValues) assert(!exported.includes(value));
});

await test('failed acceptance observes UI, runtime and closed dialog facts once without exporting identities', async () => {
  let reads = 0;
  const outputs: unknown[] = [];
  const privateValues = [secret, hostTeam, hostExecution, hostRun];
  const realm = {
    window: {
      __agentTeamsDevStore: {
        getState: () => ({ currentProvisioningRunIdByTeam: { [hostTeam]: secret } }),
      },
      electronAPI: {
        teams: {
          getTeamAgentRuntime: (name: string) => {
            assert.equal(name, hostTeam);
            reads += 1;
            return { runId: hostRun, error: secret };
          },
        },
      },
    },
    document: {
      querySelector: () => ({
        innerText:
          'Launch team\n  A model check expired before the remaining checks finished. ' +
          privateValues.join(' '),
        querySelector: (selector: string) =>
          selector.startsWith('button')
            ? { disabled: true, querySelector: () => ({ textContent: secret }) }
            : { textContent: secret },
        querySelectorAll: () => [{ innerText: 'The checks took too long ' + privateValues.join(' ') }],
      }),
    },
  };
  const page = {
    evaluate: async (source: string) => {
      // eslint-disable-next-line sonarjs/code-eval
      const value: unknown = await runInNewContext(source, realm, { timeout: 1000 });
      const projected: unknown = JSON.parse(JSON.stringify(value));
      outputs.push(projected);
      return projected;
    },
  } as unknown as Page;
  await captureNativeLaunchAcceptanceFailure(
    {
      page,
      evidence: async (name, value) => {
        assert.equal(name, 'launch-acceptance-failure.json');
        assert.deepEqual(value, {
          ui: {
            runIdPresent: true,
            runIdChanged: true,
            dialogOpen: true,
            submitDisabled: true,
            submitBusy: true,
            redNoticePresent: true,
            alertPresent: true,
          },
          runtime: { runIdPresent: true, runIdChanged: true },
          dialog: {
            dialogOpen: true,
            checking: false,
            errorNoticePresent: true,
            failure: 'notice',
            reason: 'evidence-expired',
          },
        });
      },
    },
    hostTeam,
    null
  );
  assert.equal(reads, 1);
  assert.equal(outputs.length, 3);
  assert(!JSON.stringify(outputs).includes(secret));
  assert(!JSON.stringify(outputs).includes(hostRun));
  for (const value of privateValues) assert(!JSON.stringify(outputs).includes(value));
});
