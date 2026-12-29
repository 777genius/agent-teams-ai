#!/usr/bin/env node
// Real packaged app -> normal Host -> inherited Default UI -> saved Team ->
// original Launch/Composer/Stop. Every provider request is localhost.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  configuredDefault,
  diagnosticModel,
  firstCatalogModel,
  probePrompt,
  startDefaultModelGateway,
} from './default-model-gateway.ts';
import { capturedPackagedClaude, defaultArtifact, qualifyDefaultArtifact } from './packaged-default-artifact.ts';
import { capturePackagedHostTeam, chooseSharedPackagedCreate, launchSavedPackagedHostTeam,
  observePackagedSdkActors, proveWindowsProductTeam, readPackagedHostValue,
  sendPackagedHostMessage, stopPackagedHostTeam } from './product-team-packaged.ts';
import { PackagedDefaultCdp, pause } from './packaged-default-cdp.ts';
import {
  hostDiagnosticProgress,
  type DiagnosticRequirement,
} from './packaged-default-preflight.ts';
import type { BackendLaunchModelConfigurationView } from '../../../src/features/agent-backend/contracts/launch.ts';
import {
  DefaultProcessLedger,
  stopUnregisteredApp,
  type ProcessIdentity,
} from './packaged-default-processes.ts';
// @ts-expect-error Existing shared JavaScript packaged helpers have no declarations.
import * as packaged from '../opencode-diagnostics/packaged.mjs';
// @ts-expect-error Existing shared JavaScript process/profile helpers have no declarations.
import * as platform from '../opencode-diagnostics/platform.mjs';

const {
  fingerprint,
  packagedTarget,
  prepareExistingProject,
  preparePackagedProfile,
  packagedHostProvenance,
} = packaged;
const { assertPortAvailable, isolatedEnvironment, listeners, ownedTree, processes } = platform;

interface ProviderStatus {
  providerId: string;
  supported: boolean;
  authenticated: boolean;
  verificationState: string;
  statusCheckOutcome: string;
  effectiveDefaultModel?: string | null;
  defaultModel?: string | null;
  modelCatalogRefreshState?: string;
  backend?: { kind: string };
  modelCatalog?: {
    source: string;
    status: string;
    defaultLaunchModel?: string;
    models: { launchModel: string }[];
  };
}
interface ConnectionPreference {
  authMode: string;
  compatibleEndpointEnabled: boolean;
  compatibleEndpointBaseUrl: string;
}
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
assert.equal(args.length, 4, 'Expected --packaged-executable <path> --runtime-archive <path>');
assert.equal(args[0], '--packaged-executable');
assert.equal(args[2], '--runtime-archive');
assert(path.isAbsolute(args[1]!) && path.isAbsolute(args[3]!));
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'anthropic-default-state-')));
const evidenceRoot = await mkdtemp(path.join(os.tmpdir(), 'anthropic-default-e2e-'));
const data = {
  root,
  home: path.join(root, 'home'),
  userData: path.join(root, 'user-data'),
  temp: path.join(root, 'tmp'),
  project: path.join(root, 'test-project'),
  artifact: await defaultArtifact(args[1]!),
};
const evidence: Record<string, unknown> = {
  passed: false,
  boundary:
    'real packaged app and normal captured Host; config-only save, original Launch/Composer/Stop and localhost SDK PONG',
  appSourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim(),
  artifact: data.artifact,
  steps: [],
};
const ledger = new DefaultProcessLedger();
const log: string[] = [];
let app: ChildProcess | undefined;
let appIdentity: ProcessIdentity | undefined;
let originalHost: ProcessIdentity | undefined;
let nativeSelection: Awaited<ReturnType<typeof capturedPackagedClaude>> | undefined;
let cdp: PackagedDefaultCdp | undefined;
let gateway: Awaited<ReturnType<typeof startDefaultModelGateway>> | undefined;
let scenarioComplete = false;
const record = (step: string, detail: Record<string, unknown> = {}) =>
  (evidence.steps as unknown[]).push({ step, at: new Date().toISOString(), ...detail });
const redact = (value: unknown) => String(value).replaceAll(gateway?.token ?? '\0', '[REDACTED]');
const dialog = 'document.querySelector("[data-testid=create-team-page]")';
const leadTrigger = `${dialog}.querySelector('[data-role="lead-row"] button[aria-label^="Anthropic provider,"]')`;
async function scopedPreflightCount() {
  assert(gateway);
  return gateway.requests.length;
}
async function assertEnvironmentOnlyConnection(label: string) {
  assert(cdp);
  const preference =
    await cdp.evaluate<ConnectionPreference>(`window.electronAPI.config.get().then(c => ({
    authMode:c.providerConnections.anthropic.authMode,
    compatibleEndpointEnabled:c.providerConnections.anthropic.compatibleEndpoint.enabled,
    compatibleEndpointBaseUrl:c.providerConnections.anthropic.compatibleEndpoint.baseUrl
  }))`);
  evidence[label] = preference;
  assert.equal(preference.authMode, 'auto', 'Environment inheritance requires untouched Auto auth');
  assert.equal(
    preference.compatibleEndpointEnabled,
    false,
    'This scenario must not enable a stored endpoint'
  );
  assert.equal(
    preference.compatibleEndpointBaseUrl,
    '',
    'This scenario must not save an endpoint URL'
  );
}
async function waitSettled(
  label: string,
  priorCount: number,
  requirement: DiagnosticRequirement,
  requireReadyUi = true
) {
  assert(cdp && gateway && originalHost);
  const deadline = Date.now() + 90_000;
  let quietSince = 0;
  let previousEventCount = -1;
  while (Date.now() < deadline) {
    const progress = hostDiagnosticProgress(gateway.requests, priorCount, requirement, configuredDefault);
    assert(progress.allSucceeded, 'A real native diagnostic failed');
    if (gateway.requests.length !== previousEventCount) quietSince = 0;
    previousEventCount = gateway.requests.length;
    const ready =
      !requireReadyUi ||
      (await cdp.evaluate<boolean>(`(() => {
      const d=${dialog}; return !!d && /All selected providers are ready|Selected providers ready/.test(d.innerText)
        && !/Checking selected providers|Checking provider readiness/.test(d.innerText);
    })()`));
    const children = await ledger.runtimeQuiet(data.artifact.app.path, originalHost);
    const httpInFlight = gateway.inFlight();
    if (ready && progress.ready && httpInFlight === 0 && children.length === 0) {
      if (!quietSince) quietSince = Date.now();
      if (Date.now() - quietSince >= 1000) {
        const observation = {
          requirement,
          ...progress,
          noNewModelRequests: progress.freshSelectedCount === 0,
          requireReadyUi,
          quietDurationMs: Date.now() - quietSince,
          activeNativeChildren: children,
          httpInFlight,
        };
        record(label, observation);
        return { requests: [...gateway.requests], ...observation };
      }
    } else quietSince = 0;
    await pause(300);
  }
  evidence.unsettledPreflight = gateway.requests;
  evidence.unsettledChildren = await ledger.runtimeQuiet(data.artifact.app.path, originalHost);
  throw new Error(`Native revalidation did not settle: ${label}`);
}

try {
  evidence.runtimeDelivery = await qualifyDefaultArtifact(data.artifact, args[3]!, root, repoRoot);
  let env: NodeJS.ProcessEnv;
  if (process.platform === 'win32') env = (await preparePackagedProfile(data)) as NodeJS.ProcessEnv;
  else {
    // Linux local qualification uses the same allowlisted disposable profile,
    // with every fixture/developer CLI override discarded before app startup.
    env = isolatedEnvironment({
      ...data,
      bin: '',
      node: '',
      orchestrator: '',
      opencode: '',
    }) as NodeJS.ProcessEnv;
    for (const key of Object.keys(env))
      if (
        /^(CLAUDE_CLI_PATH|CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH|CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH|OPENCODE_BIN_PATH|NODE_BINARY)$/.test(
          key
        )
      )
        delete env[key];
    env.PATH = '/usr/bin:/bin';
    for (const key of [
      'HOME',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
      'TMP',
      'TEMP',
      'TMPDIR',
      'XDG_CONFIG_HOME',
      'XDG_DATA_HOME',
      'XDG_CACHE_HOME',
      'XDG_STATE_HOME',
      'AGENT_TEAMS_ELECTRON_USER_DATA_DIR',
      'AGENT_TEAMS_ELECTRON_CLAUDE_ROOT',
    ]) {
      assert(env[key]?.startsWith(root + path.sep), `Disposable profile escaped root: ${key}`);
      await mkdir(env[key]!, { recursive: true });
    }
  }
  if (process.platform === 'win32') {
    // The isolated PATH intentionally omits Git. Inference still initializes
    // the Windows shell with tools disabled, so supply verified OS plumbing
    // once to the app launch environment, without substituting any CLI.
    const candidates = [
      ...new Set(
        [process.env.ProgramW6432, process.env.ProgramFiles, 'C:\\Program Files'].filter(Boolean)
      ),
    ].map((base) => path.join(base!, 'Git/bin/bash.exe'));
    let gitBash: string | undefined;
    for (const candidate of candidates) {
      if (
        await lstat(candidate)
          .then((info) => info.isFile())
          .catch(() => false)
      ) {
        gitBash = await realpath(candidate);
        break;
      }
    }
    assert(gitBash, 'Installed runner Git Bash is required for real Windows inference');
    env.CLAUDE_CODE_GIT_BASH_PATH = gitBash;
    evidence.gitBash = await fingerprint(gitBash);
  }
  const sentinel = (await prepareExistingProject(data)) as string;
  const productProbe = process.platform === 'win32' &&
    process.env.AGENT_TEAMS_E2E_PRODUCT_PROBE === '1';
  const productMarker = productProbe ? 'WINDOWS_PRODUCT_TEAM_E2E_' + randomUUID() : undefined;
  gateway = await startDefaultModelGateway({ productMarker });
  // These are fixture launch inputs. The app's normal provider/settings paths
  // construct all native child environments; no child launcher is substituted.
  Object.assign(env, {
    ANTHROPIC_MODEL: configuredDefault,
    ANTHROPIC_SMALL_FAST_MODEL: diagnosticModel,
    ANTHROPIC_BASE_URL: gateway.baseUrl,
    ANTHROPIC_AUTH_TOKEN: gateway.token,
    CLAUDE_CODE_SIMPLE: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CONFIG_DIR: path.join(data.home, '.claude'),
  });
  await mkdir(env.CLAUDE_CONFIG_DIR!, { recursive: true });
  // English UI assertions must be independent of the runner's system locale.
  await writeFile(
    path.join(env.CLAUDE_CONFIG_DIR!, 'agent-teams-config.json'),
    JSON.stringify({ general: { appLocale: 'en' } }),
    { flag: 'wx' }
  );
  assert.deepEqual(
    Object.keys(env)
      .filter((key) => key.startsWith('ANTHROPIC_'))
      .sort(),
    ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL'],
    "The app must receive exactly the user's four provider environment inputs"
  );
  assert(
    !Object.keys(env).some((key) =>
      /^(CLAUDE_CLI_PATH|CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH|NODE_BINARY|AGENT_TEAMS_ANTHROPIC_CONNECTION_MODE|CLAUDE_CODE_ENTRY_PROVIDER|CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST)$/.test(
        key
      )
    )
  );
  evidence.suppliedEnvironment = {
    model: env.ANTHROPIC_MODEL,
    diagnosticModel: env.ANTHROPIC_SMALL_FAST_MODEL,
    connectionMode: 'normal app Auto configuration; no host routing flags supplied',
    endpoint: gateway.baseUrl,
    credentialSource: 'local fixture only; value redacted',
    runtimeOverride: false,
  };
  await assertPortAvailable();
  ledger.start();
  // The retained release payload is inventoried above; no fork executable is run.
  app = spawn(
    data.artifact.app.path,
    [
      '--remote-debugging-port=9222',
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${data.userData}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    ],
    { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
  );
  for (const stream of [app.stdout, app.stderr])
    stream?.on('data', (chunk) => {
      if (log.join('').length < 2_097_152) log.push(String(chunk));
    });
  await new Promise<void>((resolve, reject) => {
    app!.once('spawn', () => resolve());
    app!.once('error', reject);
  });
  appIdentity = await ledger.register(app);
  const until = Date.now() + 120_000;
  let target: { webSocketDebuggerUrl: string } | undefined;
  while (Date.now() < until && !target) {
    assert(app.exitCode === null, 'Packaged app exited during startup');
    const owned = ownedTree(processes(), appIdentity) as ProcessIdentity[];
    const ports = listeners() as number[];
    if (ports.length && ports.every((pid) => owned.some((p) => p.pid === pid))) {
      const targets = await fetch('http://127.0.0.1:9222/json/list', {
        signal: AbortSignal.timeout(5000),
      })
        .then((r) => r.json())
        .catch(() => []);
      try {
        target = packagedTarget(targets, data.artifact.renderer, true, path) as typeof target;
      } catch {
        /* wait for exact file renderer */
      }
    }
    if (!target) await pause(300);
  }
  assert(target, 'Ownership-checked packaged renderer not found');
  cdp = await PackagedDefaultCdp.connect(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.bringToFront');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.wait(
    'Boolean(window.electronAPI?.startup?.getStatus && document.body)',
    'packaged preload'
  );
  const startup = await cdp.wait<{ ready: boolean; error?: string }>(
    'window.electronAPI.startup.getStatus().then(s => (s.ready || s.error) && s)',
    'native services'
  );
  assert(startup.ready && !startup.error, redact(startup.error));
  assert.equal(
    await cdp.evaluate<string>('window.electronAPI.config.get().then(c => c.general.appLocale)'),
    'en',
    'The isolated app must load its explicit English UI locale'
  );
  await cdp.wait('document.documentElement.lang === "en"', 'English renderer locale');
  const provenance = await packagedHostProvenance({ ...data, platform: process.platform },
    () => cdp!.evaluate('window.electronAPI.cliInstaller.getStatus({providerStatusMode:"defer"})'),
    { main: appIdentity }) as { host: ProcessIdentity };
  evidence.resolvedRuntime = provenance;
  originalHost = Object.freeze({ ...provenance.host });
  nativeSelection = await capturedPackagedClaude(data.userData, data.artifact);
  evidence.nativeSelection = nativeSelection;
  // ENV-only is essential here: saving the same endpoint in Settings would
  // mask a broken inherited route. The separate issue-684 test covers Settings.
  await assertEnvironmentOnlyConnection('nativeConnectionBeforeStatus');
  await cdp.evaluate(
    `window.electronAPI.config.addCustomProjectPath(${JSON.stringify(data.project)})`
  );
  const provider = await cdp.evaluate<ProviderStatus>(
    `window.electronAPI.cliInstaller.getProviderStatus('anthropic',{projectPath:${JSON.stringify(data.project)},checkReason:'launch_preflight'})`
  );
  evidence.nativeProviderStatus = provider;
  assert(
    Object.hasOwn(provider, 'effectiveDefaultModel'),
    'RUNTIME_DEFAULT_CONTRACT_MISSING: captured Host status omits effectiveDefaultModel'
  );
  assert.equal(provider.effectiveDefaultModel, configuredDefault);
  assert(provider.supported && provider.authenticated);
  assert.equal(provider.verificationState, 'verified');
  assert.equal(provider.statusCheckOutcome, 'authoritative');
  assert.equal(provider.backend?.kind, 'anthropic-compatible');
  assert.equal(provider.modelCatalog?.status, 'ready');
  assert.equal(provider.modelCatalogRefreshState, 'ready');
  assert.equal(provider.modelCatalog?.defaultLaunchModel, null,
    'Catalog inventory must not invent a default selection');
  assert(provider.modelCatalog.models.some((m) => m.launchModel === firstCatalogModel));
  assert(provider.modelCatalog.models.some((m) => m.launchModel === configuredDefault));
  record('environment-only-native-status-confirmed-without-frontend-credentials');
  const beforeDialog = await scopedPreflightCount();
  await cdp.click('[aria-label="More actions"]');
  await cdp.clickText('Teams');
  await cdp.clickText('Create Team');
  await cdp.clickText('Custom path', dialog);
  await cdp.fill('[data-testid=create-team-page] input[aria-label="Custom working directory"]', data.project);
  await cdp.fill('#team-name', 'packaged-default-model-test');
  await chooseSharedPackagedCreate(cdp);
  if (
    !(await cdp.evaluate<boolean>(
      'document.querySelector("#solo-team")?.getAttribute("aria-checked") === "true"'
    ))
  )
    await cdp.click('#solo-team');
  await waitSettled(
    'initial-create-dialog-native-revalidation-settled',
    beforeDialog,
    'fresh-diagnostic'
  );
  const label = `Default - ${configuredDefault}`;
  const labelLiteral = JSON.stringify(label).replace(
    /[<>&\u2028\u2029]/g,
    (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0')
  );
  // The option renders Default and its model in separate spans; its accessible name is stable.
  const inheritedDefaultOption = `[...document.querySelectorAll('[data-testid=team-model-selector-model-option]')].find(e => {
    const label = ${labelLiteral};
    const name = e.getAttribute('aria-label');
    return name === label || name?.startsWith(label + '. ');
  })`;
  // A collapsed selector stays mounted under a hidden ancestor, so presence alone is not expansion.
  const limitContextVisible =
    '(() => { const e=document.querySelector("#lead-limit-context"); return Boolean(e && !e.closest("[hidden]")); })()';
  const selections = [];
  for (const limitContext of [false, true]) {
    const before = await scopedPreflightCount();
    // Context controls live inside the expanded model selector. Each prior
    // iteration collapses it; an initial provider notice may start it open.
    if (!(await cdp.evaluate<boolean>(limitContextVisible))) await cdp.clickElement(leadTrigger);
    await cdp.wait(limitContextVisible, 'expanded lead model controls');
    const contextChanged =
      (await cdp.evaluate<boolean>(
        'document.querySelector("#lead-limit-context")?.getAttribute("aria-checked") === "true"'
      )) !== limitContext;
    if (contextChanged) await cdp.click('#lead-limit-context');
    await cdp.wait(
      `document.querySelector('#lead-limit-context')?.getAttribute('aria-checked') === '${limitContext}'`,
      'context state'
    );
    await cdp.wait(`Boolean(${inheritedDefaultOption})`, 'exact inherited Default option');
    const option: { text: string; aria: string; pressed: string } = await cdp.evaluate(
      `(() => { const e=${inheritedDefaultOption}; return {text:e.textContent.trim(),aria:e.getAttribute('aria-label'),pressed:e.getAttribute('aria-pressed')}; })()`
    );
    assert.equal(option.text.replace(/\s+/g, ''), `Default${configuredDefault}`);
    assert.equal(option.pressed, 'true', 'Inherited Default must remain the selected value');
    assert(option.aria === label || option.aria.startsWith(`${label}. `));
    await cdp.clickElement(leadTrigger);
    await cdp.wait(`!${limitContextVisible}`, 'collapsed lead model controls');
    await cdp.wait(
      `${leadTrigger}?.getAttribute('aria-label')?.includes(${labelLiteral})`,
      'collapsed inherited accessible name'
    );
    const trigger: { text: string; aria: string } = await cdp.evaluate(
      `(() => { const e=${leadTrigger}; return {text:e.textContent.trim(),aria:e.getAttribute('aria-label')}; })()`
    );
    assert.equal(trigger.text, `${configuredDefault} · Default`);
    assert.equal(trigger.aria, `Anthropic provider, ${label}`);
    await waitSettled(
      `context-${limitContext}-native-${contextChanged ? 'revalidation' : 'drain'}-settled`,
      before,
      contextChanged ? 'fresh-diagnostic' : 'quiet-drain'
    );
    selections.push({ limitContext, contextChanged, option, trigger });
    await cdp.screenshot(path.join(evidenceRoot, `default-context-${limitContext}.png`));
  }
  evidence.selections = selections;
  await cdp.fill('#team-name', 'packaged-default-model-test');
  await waitSettled(
    'before-config-only-toggle-drained',
    await scopedPreflightCount(),
    'quiet-drain'
  );
  if (
    await cdp.evaluate<boolean>(
      'document.querySelector("#launch-team")?.getAttribute("aria-checked") === "true"'
    )
  )
    await cdp.click('#launch-team');
  await cdp.wait(
    'document.querySelector("#launch-team")?.getAttribute("aria-checked") === "false"',
    'config-only save selected'
  );
  // Config-only mode hides the provider readiness section and resets its UI
  // state. Drain native work without requiring that intentionally hidden text.
  await waitSettled(
    'before-config-only-create-drained',
    await scopedPreflightCount(),
    'quiet-drain',
    false
  );
  await cdp.clickText('Create', dialog);
  await cdp.wait(`!${dialog}`, 'native config-only creation');
  const captured = await capturePackagedHostTeam(cdp, 'packaged-default-model-test', data.project);
  const saved = captured.roster.savedSettings!;
  assert.equal(captured.snapshot.runtimeNeverLaunched, true, 'Config-only Create must not allocate a native member');
  assert.equal(saved.limitContext, true);
  const configured = await readPackagedHostValue<BackendLaunchModelConfigurationView>(
    cdp, captured.team, 'team.launch.model.configuration.read');
  assert.equal(configured.members.length, 1);
  assert.equal(configured.members[0]!.selected?.model, configuredDefault);
  assert.equal(configured.members[0]!.selected?.context, 'model-default');
  evidence.nativeSavedRequest = { source: 'captured-host-roster', ...saved };
  await assertEnvironmentOnlyConnection('nativeConnectionAfterConfigOnlySave');
  await writeFile(path.join(evidenceRoot, 'team.meta.json'),
    JSON.stringify({ source: 'team.roster.read', handle: captured.team.handle, roster: captured.roster }, null, 2) + '\n');

  // The same saved definition is launched through the existing dialog. No direct
  // executable invocation or raw launch IPC can replace the user's persisted choice.
  const launch = await launchSavedPackagedHostTeam(cdp, captured.team);
  assert.equal(launch.expected, 1);
  const lead = captured.roster.members.find((member) => member.role === 'lead'); assert(lead);
  const live = launch.members.find((member) => member.memberId === lead.memberId); assert(live?.generation);
  assert(nativeSelection);
  const actors = await observePackagedSdkActors(ledger, nativeSelection.executable, 1);
  const requestFloor = gateway.requests.length;
  const inference = await sendPackagedHostMessage(cdp, captured.team,
    { memberId: lead.memberId, name: lead.name, generation: live.generation },
    probePrompt, gateway.requests);
  const selectedRequests = gateway.requests.slice(requestFloor).filter((r) => r.path === '/v1/messages');
  assert.equal(selectedRequests.length, 1, 'Exactly one saved-model Composer request is expected');
  assert(selectedRequests.every((r) => r.model === saved.model && r.authorized && r.allowed && r.completed));
  evidence.savedModelInference = {
    ...inference, handle: captured.team.handle, launch, actors,
    modelFromNativeMetadata: saved.model, requests: selectedRequests,
    scope: 'actual Host saved configuration -> original Launch and Composer -> official SDK -> local PONG',
  };
  await stopPackagedHostTeam(cdp, captured.team, launch, actors);
  const finalObservation = await waitSettled(
    'after-saved-model-inference-native-work-drained', await scopedPreflightCount(), 'quiet-drain', false);
  assert(gateway.requests.every((r) => r.allowed && r.completed));
  assert.equal(finalObservation.httpInFlight, 0);
  assert.deepEqual(finalObservation.activeNativeChildren, [],
    'No unfinished native provider child is permitted at success');
  assert.equal(readFileSync(sentinel, 'utf8'), 'preserve-existing-project\n');
  record('saved-model-inference-and-native-children-complete', {
    selectedModelRequests: finalObservation.selectedCount,
  });
  if (productProbe) {
    assert(cdp && appIdentity && gateway && productMarker);
    evidence.productTeam = await proveWindowsProductTeam({
      cdp, ledger, appIdentity, gatewayRequests: gateway.requests,
      nativeExecutable: nativeSelection.executable,
      project: data.project, evidenceRoot, marker: productMarker,
    });
    // Stop proves the original worker's PID+birth retired. Separately require
    // app-owned native children to drain, including asynchronous diagnostic
    // PowerShell processes started by Electron during the Stop IPC. A single
    // immediately-after-Stop census can catch such a still-exiting process;
    // this is an observation-only wait, never a test-side kill or exception.
    const productStopDrainDeadline = Date.now() + 45_000;
    let quietSince: number | null = null;
    let drainConfirmed = false;
    let activeAfterStop = await ledger.runtimeQuiet(data.artifact.app.path, originalHost);
    while (Date.now() < productStopDrainDeadline) {
      if (activeAfterStop.length === 0 && gateway.inFlight() === 0) {
        quietSince ??= Date.now();
        if (Date.now() - quietSince >= 1_000) {
          drainConfirmed = true;
          break;
        }
      } else {
        quietSince = null;
      }
      await pause(300);
      activeAfterStop = await ledger.runtimeQuiet(data.artifact.app.path, originalHost);
    }
    evidence.productStopNativeDrain = {
      confirmed: drainConfirmed,
      active: activeAfterStop,
      quietDurationMs: quietSince === null ? 0 : Date.now() - quietSince,
    };
    assert.deepEqual(
      activeAfterStop, [],
      'Real product Stop must retire the original teammate and tools'
    );
    assert(
      drainConfirmed && gateway.inFlight() === 0,
      'Real product Stop must confirm stable native child retirement before deadline'
    );
  }
  scenarioComplete = true;
} catch (error) {
  evidence.error = redact(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
  try {
    // TEST-only closed diagnostics: provider status, preflight and launch-hold rows (namespace + message).
    const rows = readFileSync(path.join(data.userData, 'logs/app-errors.ndjson'), 'utf8').split('\n').flatMap((line) => {
      try {
        const row = JSON.parse(line) as { namespace?: unknown; message?: unknown };
        return typeof row.namespace === 'string' &&
          /^(?:RuntimeProvider|Preflight|IPC:AgentBackend|Feature:AgentBackendLaunchHold|Host:ClaudeManagement|ClaudeMultimodelBridgeService|IPC:cliInstaller|CliInstallerService)/.test(row.namespace)
          ? [{ namespace: row.namespace, message: String(row.message ?? '').slice(0, 400) }] : [];
      } catch { return []; }
    });
    evidence.providerDiagnostics = rows.slice(-80);
  } catch (capture) {
    evidence.providerDiagnosticsError = String(capture).slice(0, 200);
  }
  if (cdp) {
    evidence.failureUi = await cdp
      .evaluate('document.querySelector("[data-testid=create-team-page]")?.innerText ?? document.body.innerText')
      .catch(() => 'renderer unavailable');
    // TEST-only closed facts: which Anthropic status shape the renderer can read, and its lead row.
    evidence.rendererAnthropicStatus = await cdp
      .evaluate(`(async()=>{
        const facts=(status)=>{const p=status?.providers?.find(x=>x.providerId==='anthropic')??status;
          if(!p||typeof p!=='object')return null;
          return {hasDefaultKey:Object.hasOwn(p,'effectiveDefaultModel'),effectiveDefaultModel:p.effectiveDefaultModel??null,
            backend:p.backend?.kind??null,catalog:p.modelCatalog?.status??null,
            catalogModels:Array.isArray(p.modelCatalog?.models)?p.modelCatalog.models.length:null,
            outcome:p.statusCheckOutcome??null,refresh:p.modelCatalogRefreshState??null};};
        const read=async(fn)=>{try{return facts(await fn());}catch(e){return {error:String(e?.message??e).slice(0,120)};}};
        const lead=document.querySelector('[data-role="lead-row"] button[aria-label*=" provider,"]')?.getAttribute('aria-label')??null;
        return {
          globalFull:await read(()=>window.electronAPI.cliInstaller.getStatus()),
          globalDeferred:await read(()=>window.electronAPI.cliInstaller.getStatus({providerStatusMode:'defer'})),
          project:await read(()=>window.electronAPI.cliInstaller.getProviderStatus('anthropic',{projectPath:${JSON.stringify(data.project)}})),
          storedLeadModel:localStorage.getItem('team:lastSelectedModel:anthropic'),
          leadRow:lead?lead.slice(0,160):null,
          // The Create page's own provider-status Map, read from its React hooks (no product hook):
          createStatus:(()=>{try{
            const row=document.querySelector('[data-role="lead-row"]');
            const key=row&&Object.keys(row).find(k=>k.startsWith('__reactFiber$'));
            for(let fiber=key?row[key]:null,depth=0;fiber&&depth<80;fiber=fiber.return,depth++){
              for(let hook=fiber.memoizedState,n=0;hook&&typeof hook==='object'&&n<400;hook=hook.next,n++){
                const value=Array.isArray(hook.memoizedState)?hook.memoizedState[0]:hook.memoizedState;
                if(value instanceof Map&&value.get('anthropic')?.providerId==='anthropic'){
                  const p=value.get('anthropic'),c=p.modelCatalog;
                  const launch=Array.isArray(c?.models)?c.models.map(m=>m.launchModel):[];
                  return {depth,...facts(p),catalogProvider:c?.providerId??null,
                    opusInCatalog:launch.some(m=>/opus/i.test(String(m))),
                    opusInModels:Array.isArray(p.models)&&p.models.some(m=>/opus/i.test(String(m)))};
                }
              }
            }
            return 'not-found';
          }catch(e){return 'error:'+String(e?.message??e).slice(0,80);}})(),
        };
      })()`)
      .catch(() => 'renderer unavailable');
  }
} finally {
  // Preserve transport evidence even if ownership verification/cleanup fails.
  if (gateway) evidence.requests = gateway.requests;
  if (cdp) {
    await cdp.screenshot(path.join(evidenceRoot, 'final-state.png')).catch(() => undefined);
    cdp.close();
  }
  try {
    try {
      if (app && !appIdentity) await stopUnregisteredApp(app);
    } finally {
      try {
        evidence.cleanup = await ledger.stop();
      } catch (error) {
        // On Windows the spawned child handle remains an independent cleanup
        // authority even when the CIM inventory cannot verify every PID.
        if (app && appIdentity && process.platform === 'win32') {
          try {
            await stopUnregisteredApp(app);
          } catch (handleError) {
            evidence.appHandleCleanupError = redact(handleError);
          }
        }
        throw error;
      }
    }
    const requests = gateway?.requests ?? [];
    await writeFile(
      path.join(evidenceRoot, 'preflight.ndjson'),
      requests.map((entry) => JSON.stringify(entry)).join('\n') + '\n'
    );
    if (scenarioComplete) {
      assert(hostDiagnosticProgress(requests, requests.length, 'quiet-drain', configuredDefault).ready,
        'Shutdown must not convert unfinished native work into success');
    }
    if (gateway) {
      evidence.requests = gateway.requests;
      if (scenarioComplete) assert(gateway.requests.every((r) => r.allowed && r.completed));
      await gateway.close();
    }
    await rm(root, { recursive: true, force: true });
    evidence.passed = scenarioComplete;
  } catch (error) {
    evidence.cleanupError = redact(error instanceof Error ? error.stack : error);
    evidence.passed = false;
    process.exitCode = 1;
    if (gateway) await gateway.close().catch(() => undefined);
  }
  await writeFile(path.join(evidenceRoot, 'desktop.log'), redact(log.join('')));
  await writeFile(
    path.join(evidenceRoot, 'evidence.json'),
    redact(JSON.stringify(evidence, null, 2)) + '\n'
  );
  console.log(`Packaged default-model evidence: ${evidenceRoot}`);
}
assert.equal(
  evidence.passed,
  true,
  'Packaged default-model qualification failed; inspect retained evidence'
);
