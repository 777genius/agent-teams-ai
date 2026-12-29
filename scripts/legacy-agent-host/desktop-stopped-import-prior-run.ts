import { desktopDevNode } from './desktop-dev-node.ts';
import { prepareDonorSavedPackageManager } from './desktop-donor-saved-producer.ts';
// Source preparation only. The existing desktop smoke owns all import/Launch acceptance.
import assert from 'node:assert/strict';
import { createWriteStream } from 'node:fs';
import { chmod, copyFile, lstat, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { runControlledPriorRun } from './desktop-stopped-import-controlled-prior-run.ts';
import {
  LEGACY_IMPORT_TEAM,
  CURRENT_LEGACY_SOURCE_PROMPT,
  CURRENT_LEGACY_SOURCE_REPLY,
  captureCurrentStoppedSourceInputs,
  projectCurrentStoppedProducerFailure,
  readStoppedImportSourceDiagnostics,
  stoppedImportSourceBytes, selectDesktopStoppedImportSharedHistory, readDesktopStoppedImportSharedMeta,
} from './desktop-stopped-import-fixture.ts';
import type { CurrentNativeStoppedImportSeed } from './desktop-stopped-import-fixture.ts';
import {
  connectCapturedDesktopApp,
  cleanupCapturedDesktopApp,
  captureDesktopNativeExecutable,
  selectedDesktopRuntime,
} from './desktop-captured-app.ts';
import type { DesktopCdpLibrary, DesktopCdpPort } from './desktop-captured-app.ts';
import {
  assertOwnedCdpListener,
  command,
  groupMembers,
  portOccupied,
  processTable,
  selectedCdpPort,
  compiledBundleHashes,
  projectDesktopHarnessFailure,
} from './desktop-backend-observations.ts';
import { createDesktopUiControls, desktopJsLiteral as literal } from './desktop-ui-controls.ts';
import { openOriginalCreateForm } from './desktop-create-config-ui-smoke.ts';
import { desktopProofSources } from './desktop-proof-sources.ts';
import { fileDigest, type prepareDesktopBackendFixture } from './desktop-backend-fixture.ts';
import { observeDesktopGroupLiveness } from './desktop-group-liveness.ts';
import type { startNativeTeamModel } from '../../packages/legacy-agent-host/tests/fixtures/native-claude-team/model.ts';

type Row = Record<string, unknown>;
const row = (value: unknown): Row => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Row;
};
const read = async (path: string) => row(JSON.parse(await readFile(path, 'utf8')));
const tick = () => new Promise<void>((done) => setTimeout(done, 100));

/** Reuse the stopped-import journey with genuine pre-cutover UI records and its original Stop owner. */
export async function produceDesktopCurrentStoppedTeam(options: {
  repo: string;
  fixture: Awaited<ReturnType<typeof prepareDesktopBackendFixture>>;
  cdpLibrary: DesktopCdpLibrary;
  model: Awaited<ReturnType<typeof startNativeTeamModel>>;
  evidence: Row;
}): Promise<{ assertAbsent(): void }> {
  const { fixture, model } = options;
  assert.equal(process.env.LEGACY_DESKTOP_STOPPED_IMPORT_LAUNCH, '1');
  assert.equal(process.env.LEGACY_DESKTOP_DONOR_SAVED_ONLY ?? '', '');
  const donorPath = process.env.LEGACY_DESKTOP_NATIVE_DONOR_PATH;
  assert.ok(donorPath, 'frozen native Stop donor required');
  const inputs = await captureCurrentStoppedSourceInputs(donorPath, fixture.node);
  assert.equal(await portOccupied(), false);
  assert.deepEqual(selectedDesktopRuntime(inputs.runtime.path), [], 'no earlier selected runtime');
  const team = join(fixture.root, 'claude/teams', LEGACY_IMPORT_TEAM);
  await assert.rejects(
    lstat(team),
    { code: 'ENOENT' },
    'source is created only by its original UI'
  );
  const donorPackageManager = await prepareDonorSavedPackageManager({
    root: fixture.root, donorRoot: inputs.root, node: fixture.node, runtimePath: inputs.runtime.path,
    pnpmStubSha256: fixture.pins.pnpmStubSha256, sentinelSha256: fixture.pins.sentinelSha256,
    shellProbeSha256: fixture.pins.shellProbeSha256,
  });
  const { bin } = donorPackageManager;
  for (const name of ['opencode', 'gemini', 'terminal-daemon']) {
    await copyFile(join(fixture.root, 'bin', name), join(bin, name));
    await chmod(join(bin, name), 0o700);
  }
  const devNode = desktopDevNode(process.env.LEGACY_DESKTOP_DEV_NODE);
  const runtimeCache = process.env.LEGACY_DESKTOP_CURRENT_RUNTIME_CACHE;
  const env: Record<string, string> = {
    HOME: join(fixture.root, 'home'),
    CFFIXED_USER_HOME: join(fixture.root, 'home'),
    XDG_CONFIG_HOME: join(fixture.root, 'config'),
    XDG_DATA_HOME: join(fixture.root, 'data'),
    XDG_CACHE_HOME: join(fixture.root, 'cache'),
    TMPDIR: join(fixture.root, 'tmp'),
    MAC_CHROMIUM_TMPDIR: join(fixture.root, 'tmp'),
    PATH: [
      bin,
      dirname(devNode),
      '/usr/local/bin',
      '/opt/homebrew/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    ].join(':'),
    SHELL: join(fixture.root, 'bin/shell-env'),
    TERM: 'dumb',
    NO_COLOR: '1',
    NODE_ENV: 'development',
    NODE_OPTIONS: '--max-old-space-size=8192',
    AGENT_TEAMS_ELECTRON_USER_DATA_DIR: join(fixture.root, 'userData'),
    AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: join(fixture.root, 'claude'),
    CLAUDE_ROOT: join(fixture.root, 'claude'),
    CLAUDE_CONFIG_DIR: join(fixture.root, 'claude'),
    CODEX_HOME: join(fixture.root, 'config/codex'),
    OPENCODE_CONFIG_DIR: join(fixture.root, 'config/opencode'),
    CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: inputs.runtime.path,
    ...(runtimeCache === undefined ? {} : { CLAUDE_DEV_RUNTIME_CACHE_ROOT: runtimeCache }),
    CLAUDE_DEV_RUNTIME_DISABLE_GH: '1',
    NODE_BINARY: fixture.node,
    pnpm_config_verify_deps_before_run: 'warn',
    ANTHROPIC_BASE_URL: model.url,
    ANTHROPIC_API_KEY: 'TEST-current-legacy-only-key',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
  assert.ok(!Object.keys(env).some((key) => key.includes('BACKEND_DESCRIPTOR')));
  const steps: Row[] = [],
    proof: Row = {
      status: 'INCOMPLETE',
      sourceKind: 'actual-current-native-solo',
      producer: inputs,
      steps,
      scope:
        'Pinned pre-cutover frontend creates shared-history solo Claude, one local text turn, original Stop, UI Task and ordinary Quit before Host import',
      excluded: [
        'donor4a native history',
        'vendor authentication',
        'multi-member prior-native import',
      ],
      hostDescriptorPresent: false,
    };
  options.evidence.currentStoppedProducer = proof;
  let phase = 'connect';
  let failureObservation: Row | undefined;
  const receiptPath = join(fixture.root, 'stopped-import-prior-run.json');
  const log = createWriteStream(join(fixture.root, 'desktop-current-stopped-app.log'), {
    mode: 0o600,
  });
  const invocation = [
    devNode,
    fixture.packageManager.entry,
    'dev:mcp',
    '--remoteDebuggingPort',
    String(selectedCdpPort),
  ];
  // The old frontend should discover no Codex; preserve the consumer's sentinel for its own epoch.
  const vendorCodex = join(fixture.root, 'claude/local/node_modules/.bin/codex');
  const heldVendorCodex = join(bin, 'consumer-codex-sentinel');
  assert.equal(await fileDigest(vendorCodex), fixture.pins.sentinelSha256);
  await rename(vendorCodex, heldVendorCodex);
  const app = spawn(invocation[0]!, invocation.slice(1), {
    cwd: inputs.root,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const group = app.pid ?? 0;
  let spawnError = false,
    appIdentity = '',
    quitRequested = false;
  let cdp: DesktopCdpPort | undefined,
    seed: Omit<CurrentNativeStoppedImportSeed, 'priorRun'> | undefined;
  const native = captureDesktopNativeExecutable(inputs.runtime.path, group);
  const readAppIdentity = () =>
    execFileSync('/bin/ps', ['-p', String(group), '-o', 'lstart=,command='], {
      encoding: 'utf8',
      timeout: 3000,
    }).trim();
  const assertAppLive = () => {
    assert.equal(app.exitCode, null);
    assert.equal(app.signalCode, null);
    assert.ok(groupMembers(group).some((entry) => entry.pid === group && entry.ppid === process.pid));
    assert.equal(readAppIdentity(), appIdentity);
  };
  const assertAbsent = () => {
    assert.equal(app.exitCode, 0);
    assert.equal(app.signalCode, null);
    assert.deepEqual(groupMembers(group), []);
    assert.equal(processTable().some((entry) => entry.pid === group), false);
    assert.deepEqual(native.remaining(), []);
    assert.deepEqual(selectedDesktopRuntime(inputs.runtime.path), []);
  };
  app.once('error', () => {
    spawnError = true;
  });
  app.stdout.pipe(log, { end: false });
  app.stderr.pipe(log, { end: false });
  try {
    assert.ok(group > 0);
    appIdentity = readAppIdentity();
    proof.app = { pid: group, processGroup: group, identity: appIdentity, invocation };
    // The donor predates the dev supervisor and owns Electron in its launcher group.
    const connected = await connectCapturedDesktopApp({
      app,
      group,
      spawnError: () => spawnError,
      packed: undefined,
      cdpLibrary: options.cdpLibrary,
      evidence: proof,
    });
    cdp = connected.cdp;
    const renderer = cdp;
    assertAppLive();
    const rendererPid = assertOwnedCdpListener(group);
    const rendererCommand = command(rendererPid);
    assert.ok(
      rendererCommand === inputs.electron.path || rendererCommand.startsWith(inputs.electron.path + ' '),
      'selected original Electron'
    );
    proof.donorCodexAvailabilitySha256 = await fileDigest(donorPackageManager.receiptPath);
    proof.bundles = await compiledBundleHashes(join(inputs.root, 'dist-electron'));
    const assertOriginal = () => {
      assertAppLive();
      assert.equal(assertOwnedCdpListener(group), rendererPid);
      native.observe();
      assert.deepEqual(model.failures, []);
    };
    const ui = createDesktopUiControls(renderer, {
      assertOwnedRenderer: assertOriginal,
      step: (value) => steps.push({ ...value, producerPhase: phase,
        catalogRequests: model.currentLegacyCatalogRequests }),
    });
    phase = 'create-form';
    await openOriginalCreateForm(renderer, ui, join(fixture.root, 'workspace'), LEGACY_IMPORT_TEAM);
    const page = '[data-testid="create-team-page"]';
    phase = 'model-selection';
    await ui.scrollTo(page + ' button[aria-label*=" provider,"]', 'current original lead model');
    await ui.click(page + ' button[aria-label*=" provider,"]', 'open current original lead model');
    const option =
      page + ' [data-testid="team-model-selector-model-option"][aria-label^="Sonnet 4.6"]';
    await ui.scrollTo(option, 'current Sonnet4.6');
    await ui.click(option, 'select current Sonnet4.6');
    await ui.waitRead(
      `(() => {const b=document.querySelector('${page} #lead-effort');return b instanceof HTMLButtonElement&&b.disabled&&b.textContent.trim()==="Not supported";})()`,
      'current compatible catalogue omits unsupported effort'
    );
    assert.equal(
      await renderer.evaluate(
        `document.querySelectorAll('${page} input[aria-label^="Member "]').length`
      ),
      0
    );
    phase = 'launch-settings';
    const optional = row(
      await ui.waitRead(
        `(()=>{const b=[...document.querySelectorAll('${page} button[aria-controls]')].find(e=>e.textContent.includes('Optional launch settings'));return b?{id:b.getAttribute('aria-controls'),expanded:b.getAttribute('aria-expanded')}:null})()`,
        'current launch settings'
      )
    );
    if (optional.expanded !== 'true') {
      const selector = page + ' button[aria-controls=' + JSON.stringify(optional.id) + ']';
      await ui.scrollTo(selector, 'current launch settings');
      await ui.click(selector, 'expand current launch settings once');
    }
    await selectDesktopStoppedImportSharedHistory(ui);
    await ui.scrollTo(page + ' #team-prompt', 'current original prompt');
    await ui.click(page + ' #team-prompt', 'type one current source input');
    await renderer.send('Input.insertText', { text: CURRENT_LEGACY_SOURCE_PROMPT });
    await ui.waitRead(
      `document.querySelector('${page} #team-prompt')?.value===${literal(CURRENT_LEGACY_SOURCE_PROMPT)}`,
      'one current prompt retained'
    );
    await ui.scrollTo(page + ' #create-skip-permissions', 'current original permissions');
    const skip = await renderer.evaluate(
      `document.querySelector('${page} #create-skip-permissions')?.getAttribute('data-state')`
    );
    assert.ok(skip === 'checked' || skip === 'unchecked');
    if (skip === 'checked')
      await ui.click(page + ' #create-skip-permissions', 'retain ordinary source permissions');
    await ui.waitRead(
      `document.querySelector('${page} #create-skip-permissions')?.getAttribute('data-state')==='unchecked'`,
      'ordinary source permission choice retained'
    );
    assert.equal(
      await renderer.evaluate(
        `document.querySelector('${page} #launch-team')?.getAttribute('data-state')`
      ),
      'checked'
    );
    phase = 'create-launch';
    await ui.scrollTo(page + ' button', 'current original Create', 'Create');
    try {
      await ui.click(page + ' button', 'create and launch one current solo Team', 'Create');
    } catch (error) {
      // Passive diagnostic: which Create gates held the button (the dialog already exposes them).
      const gates = await renderer.evaluate(
        `(() => {const b=[...document.querySelectorAll('${page} button[data-submit-gates]')][0];return b?{gates:b.getAttribute('data-submit-gates'),submit:b.getAttribute('data-submit-state'),prepare:b.getAttribute('data-prepare-state'),disabled:b.disabled}:null})()`
      ).catch(() => null);
      throw new Error(`${error instanceof Error ? error.message : String(error)}; Create gates: ${JSON.stringify(gates)}`, { cause: error });
    }
    await ui.waitRead(`!document.querySelector('${page}')`, 'current Create completes', 90_000);
    const poll = async <T>(
      observe: () => Promise<T>,
      accepts: (value: T) => boolean,
      label: string
    ) => {
      const deadline = Date.now() + 90_000;
      let value = await observe();
      while (!accepts(value) && Date.now() < deadline) {
        assertOriginal();
        await tick();
        value = await observe();
      }
      assert.ok(accepts(value), label);
      return value;
    };
    phase = 'source-identity';
    const launch = await poll(
      () =>
        read(join(team, 'launch-state.json')).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return row({});
          throw error;
        }),
      (state) =>
        state.version === 2 &&
        typeof state.leadSessionId === 'string' &&
        typeof state.publicationRunId === 'string',
      'actual source launch identity'
    );
    assert.equal(launch.teamName, LEGACY_IMPORT_TEAM);
    assert.deepEqual(launch.expectedMembers, []);
    assert.deepEqual(launch.members, {});
    const config = await read(join(team, 'config.json'));
    assert.deepEqual(
      (config.members as unknown[]).map((value) => row(value).name),
      ['team-lead']
    );
    assert.equal(config.leadSessionId, launch.leadSessionId);
    proof.sourceRunId = launch.publicationRunId;
    proof.sourceSessionId = launch.leadSessionId;
    phase = 'reply';
    await ui.click('button[aria-label^="lead,"]', 'open original current lead thread');
    await ui.waitRead(
      `document.body.innerText.includes(${literal(CURRENT_LEGACY_SOURCE_REPLY)})`,
      'actual current source reply visible',
      90_000
    );
    assert.equal(model.currentLegacyTurns?.length, 1);
    const shot = row(
      await renderer.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    );
    const screenshot = join(fixture.root, 'desktop-current-stopped-source.png');
    await writeFile(screenshot, Buffer.from(String(shot.data), 'base64'), {
      mode: 0o600,
      flag: 'wx',
    });
    proof.screenshot = { path: screenshot, sha256: await fileDigest(screenshot) };
    native.observe();
    const beforeStop = native.remaining();
    assert.ok(beforeStop.length >= 1, 'original source CLI still alive before Stop');
    phase = 'stop';
    await ui.click('button[aria-label="Stop"]', 'original current source Stop exactly once');
    const stopped = await poll(
      () =>
        read(join(team, 'launch-stopped.json')).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return row({});
          throw error;
        }),
      (state) => state.nativeRelease !== undefined,
      'original source Stop publishes its branded release'
    );
    const release = row(stopped.nativeRelease),
      target = row(release.target);
    assert.equal(target.teamName, LEGACY_IMPORT_TEAM);
    assert.equal(target.runId, launch.publicationRunId);
    assert.equal(target.sessionId, launch.leadSessionId);
    const sourceChild = beforeStop.find((child) => child.pid === target.rootPid);
    assert.ok(sourceChild, 'release identifies the original observed live child');
    assert.equal(sourceChild.pgid, target.rootPid);
    assert.equal(row(release.process).rootStartIdentity, 'ps:' + sourceChild.birth);
    await poll(
      async () => native.remaining(),
      (remaining) => remaining.length === 0,
      'all original source native children absent'
    );
    proof.proof = release;
    phase = 'create-task';
    const taskRoot = join(fixture.root, 'claude/tasks', LEGACY_IMPORT_TEAM);
    const tasks = async () =>
      Promise.all(
        (
          await readdir(taskRoot).catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return [];
            throw error;
          })
        )
          .filter((name) => /^[A-Za-z0-9_-]+\.json$/.test(name))
          .map((name) => read(join(taskRoot, name)))
      );
    assert.deepEqual(await tasks(), [], 'source text turn created no tasks');
    await ui.click('button', 'original source Create Task', 'Task');
    await ui.waitRead(
      `Boolean(document.querySelector('[role="dialog"] #task-subject'))`,
      'source Task dialog'
    );
    await ui.click('[role="dialog"] #task-subject', 'type source saved Task subject');
    const subject = 'TEST saved after original current Claude Stop';
    await renderer.send('Input.insertText', { text: subject });
    assert.equal(
      await renderer.evaluate(
        `document.querySelector('[role="dialog"] #task-start-immediately')?.getAttribute('data-state')??'unchecked'`
      ),
      'unchecked'
    );
    await ui.click(
      '[role="dialog"] button',
      'save one source Task without runtime input',
      'Create'
    );
    await ui.waitRead(
      `!document.querySelector('[role="dialog"] #task-subject')`,
      'source Task saved'
    );
    const created = await tasks();
    assert.equal(created.length, 1);
    const task = created[0]!;
    assert.equal(task.subject, subject);
    assert.equal(task.status, 'pending');
    assert.equal(typeof task.id, 'string');
    assert.equal(
      model.currentLegacyTurns?.length,
      1,
      'saving a stopped Task never submits another input'
    );
    phase = 'stop-proof';
    const diagnostics = await readStoppedImportSourceDiagnostics(fixture.root, {
      node: fixture.node,
      electron: inputs.electron.path,
    });
    assert.equal(row(diagnostics.canonicalNodeRead).canonicalReleaseCurrent, true);
    assert.equal(row(diagnostics.canonicalNodeRead).proofParseable, true);
    proof.originalStopDiagnostics = diagnostics;
    proof.sourceTask = task;
    assertOriginal();
    assert.ok(
      !groupMembers(group).some(
        (entry) => command(entry.pid) === fixture.node + ' ' + fixture.hostEntry
      )
    );
    phase = 'quit';
    quitRequested = true;
    await renderer.evaluate('window.electronAPI.windowControls.close()').catch(() => undefined);
    const deadline = Date.now() + 20_000;
    while (
      Date.now() < deadline &&
      (app.exitCode === null ||
        groupMembers(group).length ||
        native.remaining().length ||
        selectedDesktopRuntime(inputs.runtime.path).length)
    )
      await tick();
    assertAbsent();
    assert.equal(await portOccupied(), false);
    proof.nativeChildren = { captured: native.captured(), remaining: [], unmatched: [] };
    proof.ordinaryQuit = {
      requestedOnce: true,
      exitCode: app.exitCode,
      signalCode: app.signalCode,
      originalGroupAbsent: true,
      remaining: [],
      listenerAbsent: true,
    };
    phase = 'oracle-drain';
    assert.ok(model.finishCurrentLegacySource);
    const sourceModel = await model.finishCurrentLegacySource();
    assert.equal(sourceModel.turns[0]!.model, 'claude-sonnet-4-6');
    proof.model = sourceModel;
    proof.sourceNativeInputs = 1;
    assert.deepEqual(model.observations, []);
    assert.deepEqual(model.probes, []);
    assert.deepEqual(model.failures, []);
    phase = 'source-capture';
    const roots: string[] = [],
      absentRoots: string[] = [];
    for (const path of [
      team,
      taskRoot,
      join(fixture.root, 'userData/data/attachments', LEGACY_IMPORT_TEAM),
      join(fixture.root, 'userData/data/task-attachments', LEGACY_IMPORT_TEAM),
    ]) {
      try {
        const stat = await lstat(path);
        assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
        roots.push(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        absentRoots.push(path);
      }
    }
    assert.ok(roots.includes(team) && roots.includes(taskRoot));
    const meta = await readDesktopStoppedImportSharedMeta(team);
    assert.equal(meta.cwd, join(fixture.root, 'workspace'));
    assert.equal(meta.prompt, CURRENT_LEGACY_SOURCE_PROMPT);
    assert.equal(meta.providerId, 'anthropic');
    assert.equal(meta.model, 'claude-sonnet-4-6');
    assert.equal(meta.effort, undefined);
    assert.equal(Object.hasOwn(meta, 'effort'), false);
    assert.equal(meta.skipPermissions, false);
    const savedSettings = Object.fromEntries(
      [
        'cwd',
        'providerId',
        'model',
        'effort',
        'fastMode',
        'prompt',
        'skipPermissions',
        'syncModelsWithLead',
        'limitContext',
      ]
        .filter((key) => meta[key] !== undefined)
        .map((key) => [key, meta[key]])
    );
    seed = {
      sourceKind: 'actual-current-native-solo',
      teamName: LEGACY_IMPORT_TEAM,
      displayName:
        typeof meta.displayName === 'string' && meta.displayName.trim()
          ? meta.displayName
          : LEGACY_IMPORT_TEAM,
      sourceCardLabel: LEGACY_IMPORT_TEAM,
      taskId: String(task.id),
      sourceTask: task,
      savedSettings: savedSettings as CurrentNativeStoppedImportSeed['savedSettings'],
      roots,
      absentRoots,
      before: await stoppedImportSourceBytes(fixture.root, roots),
    };
    proof.source = { roots, absentRoots, files: seed.before };
    proof.status = 'PASS';
  } catch (error) {
    try {
      failureObservation = projectCurrentStoppedProducerFailure({
        phase, source: projectDesktopHarnessFailure(error, options.repo, desktopProofSources),
        model, captured: native.captured(), steps,
      });
    } catch { failureObservation = { phase, source: { kind: 'unclassified', frames: [] } }; }
    if (/^Error: CDP command timed out: /u.test(String(error))) proof.failureLiveness = await observeDesktopGroupLiveness(group);
    proof.failure = error instanceof Error ? error.message.slice(0, 4000) : 'current source failed';
    throw error;
  } finally {
    if (cdp && !quitRequested && app.exitCode === null && app.signalCode === null) {
      quitRequested = true;
      try {
        assertAppLive(); assertOwnedCdpListener(group);
        await cdp.evaluate('window.electronAPI.windowControls.close()');
      } catch {
        /* Captured original cleanup follows. */
      }
    }
    if (cdp) await cdp.close().catch(() => undefined);
    const cleanup = await cleanupCapturedDesktopApp({
      app,
      group,
      fixture,
      evidence: proof,
      appIdentity,
      hostPid: undefined,
      packedRelaunchMode: false,
    });
    try {
      await assert.rejects(lstat(vendorCodex), { code: 'ENOENT' });
      await rename(heldVendorCodex, vendorCodex);
      assert.equal(await fileDigest(vendorCodex), fixture.pins.sentinelSha256);
      assertAbsent();
    } catch (error) {
      proof.status = 'INCOMPLETE';
      proof.donorCleanupFailure = error instanceof Error ? error.message : 'donor cleanup failed';
    }
    proof.cleanup = cleanup;
    const nativeChildrenAfterCleanup = {
      captured: native.captured(),
      remaining: native.remaining(),
      unmatched: selectedDesktopRuntime(inputs.runtime.path),
    };
    proof.nativeChildrenAfterCleanup = nativeChildrenAfterCleanup;
    if (
      native.remaining().length ||
      selectedDesktopRuntime(inputs.runtime.path).length ||
      cleanup.cleanupFailure ||
      cleanup.remaining === null ||
      cleanup.remaining.length
    )
      proof.status = 'INCOMPLETE';
    try {
      assert.deepEqual(await captureCurrentStoppedSourceInputs(inputs.root, fixture.node), inputs);
      proof.sourceFrozen = true;
    } catch (error) {
      proof.status = 'INCOMPLETE';
      proof.freezeFailure =
        error instanceof Error ? error.message.slice(0, 4000) : 'source changed';
    }
    if (proof.status !== 'PASS') {
      try {
        const observation = {
          diagnostic: 'current-stopped-producer',
          ...(failureObservation ?? { phase: 'cleanup-or-freeze', source: { kind: 'unclassified', frames: [] } }),
          sourceFrozen: proof.sourceFrozen === true, cleanupFailed: cleanup.cleanupFailure !== undefined,
          cleanupEmpty: cleanup.remaining === null ? null : cleanup.remaining.length === 0,
          capturedNativeEmpty: nativeChildrenAfterCleanup.remaining.length === 0,
          unmatchedNativeEmpty: nativeChildrenAfterCleanup.unmatched.length === 0,
        };
        const encoded = JSON.stringify(observation);
        assert.ok(Buffer.byteLength(encoded) <= 4096);
        proof.failureObservation = observation;
        console.log(encoded);
      } catch { /* Keep the original failure and cleanup. */ }
    }
    app.stdout.unpipe(log);
    app.stderr.unpipe(log);
    await new Promise<void>((done) => log.end(done));
    await writeFile(receiptPath, JSON.stringify(proof, null, 2), { mode: 0o600, flag: 'wx' });
    assert.equal(
      proof.status,
      'PASS',
      'current source finished original Stop, Quit, absence and frozen input: ' +
        JSON.stringify({
          failure: typeof proof.failure === 'string' ? proof.failure.slice(0, 1000) : null,
          freezeFailure:
            typeof proof.freezeFailure === 'string' ? proof.freezeFailure.slice(0, 1000) : null,
          sourceFrozen: proof.sourceFrozen === true,
          cleanupFailed: cleanup.cleanupFailure !== undefined,
          cleanupRemaining: cleanup.remaining?.length ?? null,
          capturedNativeRemaining: nativeChildrenAfterCleanup.remaining.length,
          unmatchedSelected: nativeChildrenAfterCleanup.unmatched.length,
        })
    );
  }
  assert.ok(seed);
  await writeFile(
    join(fixture.root, 'stopped-import-ui-seed.json'),
    JSON.stringify(
      { ...seed, priorRun: { path: receiptPath, sha256: await fileDigest(receiptPath) } },
      null,
      2
    ),
    { mode: 0o600, flag: 'wx' }
  );
  return { assertAbsent };
}


if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename)
  await runControlledPriorRun(process.argv[2]!, process.argv[3] === '--read-only');
