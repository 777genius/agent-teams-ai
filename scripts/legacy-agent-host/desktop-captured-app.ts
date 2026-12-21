import type { DesktopDevCustody } from './desktop-dev-custody.ts';
import assert from 'node:assert/strict';
import { execFileSync, type ChildProcess } from 'node:child_process';
import { constants, realpathSync } from 'node:fs';
import { readDesktopNativeStopSessions } from './desktop-native-stop-fixture.ts';
import { runtimeDigest } from '../../packages/legacy-agent-host/dist/runtime/identity.js';
import { createDesktopUiControls } from './desktop-ui-controls.ts';
import { macCdpListenerSources, observeCdpListenerHolders, soleCdpListener, type CdpListenerHolder } from './desktop-relaunch-cdp-listener.ts';
import { assertDesktopMembershipProjectBindings, readDesktopProjectExecutionState, type DesktopProjectBindingCapture } from './desktop-created-project-selection.ts';
import { copyFile, lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { checkpoint } from './desktop-resume-records.ts';
import { attachRendererDiagnostics, readRendererFailureSnapshot } from './desktop-team-ui-smoke.ts';
import { assertFirstResumeMetadataAbsent, observeDesktopMetadataClose } from './desktop-opencode-v2-cold-metadata.ts';
import { bounded } from './desktop-proof-bounds.ts';
import { fileDigest } from './desktop-backend-fixture.ts';
import { assertDesktopSavedTeamBindingsMode, assertOwnedCdpListener, command, processTable, selectedCdpPort, compiledBundleHashes, getTargets, portOccupied,
  readRendererBackendConnections, safeGroupSnapshot, settledGroupMembers, observeExitedAppGroup, observeOriginalAppReap, isCapturedOriginalNodeZombie, groupMembers } from './desktop-backend-observations.ts';
import type { ProcessIdentity } from './desktop-backend-observations.ts';
import type { prepareDesktopBackendFixture } from './desktop-backend-fixture.ts';
import type { readCapturedCandidateElectron } from './candidate-electron.ts';
import type { DesktopClaudeCheckpointUpgrade } from './desktop-claude-checkpoint-upgrade.ts';
export interface DesktopCdpPort {
  on(method: string, listener: (value: unknown) => void): void;
  send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  evaluate(expression: string, timeoutMs?: number): Promise<unknown>;
  close(): Promise<void>;
}
export interface DesktopCdpLibrary { CdpClient: { connect(url: string): Promise<DesktopCdpPort> } }
type Evidence = Record<string, unknown>;
type Fixture = Awaited<ReturnType<typeof prepareDesktopBackendFixture>>;
type Packed = Pick<Awaited<ReturnType<typeof readCapturedCandidateElectron>>,
  'executable' | 'executableSha256' | 'appAsar' | 'appAsarSha256' | 'rendererUrl'> | undefined;
const object = (value: unknown): Evidence => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Evidence;
};
const tick = () => new Promise<void>(done => setTimeout(done, 100));

/** Retain the original bounded failure observations without changing cleanup authority. */
export async function captureDesktopRendererFailure(cdp: DesktopCdpPort, options: {
  group: number; root: string; screenshotName: string; evidence: Evidence; custody?: DesktopDevCustody;
}): Promise<void> {
  const { group, root, screenshotName, evidence } = options;
  try {
    options.custody?.assertLive();
    assertOwnedCdpListener(group);
    try {
      evidence.rendererFailureSnapshot = await bounded(readRendererFailureSnapshot(cdp), 4000, 'read renderer startup snapshot');
    } catch {
      evidence.rendererFailureSnapshot = { unavailable: true };
    }
    const screenshot = object(await bounded(
      cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }), 5000, 'failure screenshot'
    ));
    assert.equal(typeof screenshot.data, 'string');
    const screenshotPath = join(root, screenshotName);
    await writeFile(screenshotPath, Buffer.from(String(screenshot.data), 'base64'), { mode: 0o600 });
    evidence.failureScreenshot = { path: screenshotPath, sha256: await fileDigest(screenshotPath) };
  } catch (captureError) {
    evidence.failureScreenshotUnavailable = captureError instanceof Error ? captureError.message.slice(0, 1000) : 'unavailable';
  }
}

/** Read-only census of one explicitly selected TEST executable; paths confer no signal authority. */
export function selectedDesktopRuntime(executable: string): ProcessIdentity[] {
  return execFileSync('/bin/ps', ['-ax', '-o', 'pid=,ppid=,pgid=,comm='], {
    encoding: 'utf8', timeout: 3000,
  }).trim().split('\n').flatMap((line) => {
    const found = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    return found?.[4] === executable
      ? [{ pid: Number(found[1]), ppid: Number(found[2]), pgid: Number(found[3]) }] : [];
  });
}

/** Existing producer witness, shared by saved-only and original-Stop source epochs. */
export function captureDesktopNativeExecutable(executable: string, group: number) {
  const originals = new Map<string, ProcessIdentity & { birth: string; ancestry: number[] }>();
  const birth = (pid: number): string | undefined => {
    try {
      return execFileSync('/bin/ps', ['-p', String(pid), '-o', 'lstart='], {
        encoding: 'utf8', timeout: 3000,
      }).trim() || undefined;
    } catch (error) {
      if (!processTable().some((entry) => entry.pid === pid)) return undefined;
      throw error;
    }
  };
  return {
    observe() {
      const table = processTable(), roots = new Set(table.filter((entry) => entry.pgid === group).map((entry) => entry.pid));
      for (const child of selectedDesktopRuntime(executable)) {
        const started = birth(child.pid);
        if (!started) continue;
        const key = String(child.pid) + ':' + started;
        if (originals.has(key)) continue;
        let parent = child.ppid;
        const ancestry: number[] = [];
        while (parent && !roots.has(parent) && ancestry.length < 64) {
          ancestry.push(parent);
          parent = table.find((entry) => entry.pid === parent)?.ppid ?? 0;
        }
        assert.ok(roots.has(parent), 'new TEST runtime child descends from the original app, never path-only adoption');
        ancestry.push(parent);
        assert.equal(birth(child.pid), started, 'same original child before and after ancestry read');
        originals.set(key, { ...child, birth: started, ancestry });
        assert.ok(originals.size <= 32, 'finite original runtime child census');
      }
    },
    captured: () => [...originals.values()],
    remaining() {
      const present = new Set(processTable().map((entry) => entry.pid));
      return [...originals.values()].filter((child) => present.has(child.pid) && birth(child.pid) === child.birth);
    },
  };
}
/** Existing bounded startup and CDP ownership checks shared by two captured TEST epochs. */
export async function connectCapturedDesktopApp(options: {
  app: ChildProcess; group: number; spawnError(): boolean; packed: Packed;
  cdpLibrary: DesktopCdpLibrary; evidence: Evidence; custody?: DesktopDevCustody;
}) {
  const { app, group, packed, cdpLibrary, evidence, custody } = options;
  let desktopGroup = group;
  const startupStarted = performance.now();
  const startupBudgetMs = 180_000;
  const startupTimeline: Record<string, unknown>[] = [];
  evidence.startup = {
    budgetMs: startupBudgetMs,
    rationale:
      'Attempt3 measured main build41.75s and Electron launch about71s after invocation; former90s budget left about19s for app/CDP. Only dev startup/readiness budget extended.',
    clock: 'monotonic performance.now elapsed milliseconds',
    timeline: startupTimeline,
  };
  let lastStartupSample = -1000;
  let target: Record<string, unknown> | undefined;
  while (performance.now() - startupStarted < startupBudgetMs) {
    const phase: Record<string, unknown> = {
      portOccupied: null,
      targetCount: null,
      matchingMainCount: null,
    };
    try {
      assert.equal(options.spawnError(), false, 'captured pnpm launch failed');
      assert.equal(app.exitCode, null, 'captured app exited during startup');
      if (custody) {
        let captured = false;
        try { captured = custody.capture(); } catch (error) { assert.fail(`desktop custody capture refused: ${String(error)}`); }
        if (!captured) { await tick(); continue; }
        desktopGroup = custody.desktopGroup; custody.assertLive();
      }
      assert.ok(performance.now() - startupStarted < startupBudgetMs, 'original startup budget exhausted');
      if (await portOccupied()) {
        phase.portOccupied = true;
        evidence.cdpListener = assertOwnedCdpListener(desktopGroup);
        const targets = await getTargets();
        const pages = targets.filter(
          (row) =>
            row.type === 'page' &&
            typeof row.url === 'string' &&
            (packed ? row.url.split(/[?#]/u)[0] === packed.rendererUrl : /^http:\/\/localhost:\d+\/?(?:[#?].*)?$/.test(row.url))
        );
        phase.targetCount = targets.length;
        phase.matchingMainCount = pages.length;
        phase.hasMatchingMain = pages.length === 1;
        if (pages.length === 1) {
          target = pages[0];
          break;
        }
      } else phase.portOccupied = false;
    } catch (error) {
      phase.errorName = error instanceof Error ? error.name : 'unknown';
      if (error instanceof assert.AssertionError) throw error;
      // Read-only readiness discovery may race the test app's listener startup.
    } finally {
      const elapsedMs = Math.round(performance.now() - startupStarted);
      if (elapsedMs - lastStartupSample >= 1000 && startupTimeline.length < 180) {
        lastStartupSample = elapsedMs;
        let groupSnapshot: unknown;
        try {
          groupSnapshot = safeGroupSnapshot(group);
        } catch {
          groupSnapshot = { unavailable: true };
        }
        startupTimeline.push({
          elapsedMs,
          ...phase,
          processGroup: groupSnapshot,
          appExitCode: app.exitCode,
          appSignalCode: app.signalCode,
          spawnError: options.spawnError(),
        });
      }
    }
    await tick();
  }
  evidence.startupOutcome = {
    elapsedMs: Math.round(performance.now() - startupStarted),
    matchingMainFound: target !== undefined,
    appExitCode: app.exitCode,
    appSignalCode: app.signalCode,
    spawnError: options.spawnError(),
  };
  assert.ok(target, 'one main TEST renderer target becomes available');
  assert.equal(typeof target.webSocketDebuggerUrl, 'string');
  custody?.assertLive();
  assertOwnedCdpListener(desktopGroup);
  const rawCdp = await bounded(
    cdpLibrary.CdpClient.connect(String(target.webSocketDebuggerUrl)),
    5000,
    'attach captured renderer'
  );
  const guard = () => { custody?.assertLive(); assertOwnedCdpListener(desktopGroup); };
  const cdp: DesktopCdpPort = custody ? {
    on: (method, listener) => rawCdp.on(method, listener),
    send: (method, params, timeoutMs) => { guard(); return rawCdp.send(method, params, timeoutMs); },
    evaluate: (expression, timeoutMs) => { guard(); return rawCdp.evaluate(expression, timeoutMs); },
    close: () => rawCdp.close(),
  } : rawCdp;
  evidence.rendererTarget = { id: target.id, url: target.url };
  return { cdp, target, startupStarted, startupBudgetMs, group: desktopGroup };
}
/** Existing descriptor, compiled bytes and safe HOME checks; no product mutation. */
export async function verifyCapturedDesktopBinding(options: {
  cdp: DesktopCdpPort; mode: string; fixture: Fixture; evidence: Evidence; repo: string; packed: Packed;
  remainingStartupMs?: number; custody?: DesktopDevCustody;
  savedTeamBindings?: { handleId: string; executionHandleId?: string; original: readonly Evidence[] };
} & ({ group: number; assertOwnedRenderer?: never } | { group?: never; assertOwnedRenderer(): void })): Promise<void> {
  const { cdp, group, mode, fixture, evidence, repo, packed } = options;
  const assertCurrent = () => { options.custody?.assertLive(); if (options.assertOwnedRenderer) options.assertOwnedRenderer(); else { assert.ok(group !== undefined); assertOwnedCdpListener(group); } };
  const bridgeDeadline = performance.now() + Math.min(60_000, options.remainingStartupMs ?? 60_000);
  let connections: Record<string, unknown> | undefined;
  let discoveryAttempts = 0;
  const transientDiscovery: string[] = [];
  while (performance.now() < bridgeDeadline) {
    assertCurrent();
    const discovery = await readRendererBackendConnections(cdp, options.remainingStartupMs === undefined
      ? undefined : Math.floor(bridgeDeadline - performance.now()));
    if (discovery.kind === 'read') {
      discoveryAttempts++;
      connections = object(discovery.value);
      if (connections.state === 'ready') break;
      assert.ok(
        ['hold', 'unconfigured'].includes(String(connections.state)),
        'unexpected discovery state'
      );
    } else if (transientDiscovery.length < 16) transientDiscovery.push(discovery.reason);
    await tick();
  }
  evidence.discoveryReadiness = { attempts: discoveryAttempts, transient: transientDiscovery };
  evidence.discovery = connections;
  assert.ok(connections, 'read-only backend discovery became available within its bound');
  assert.equal(connections.state, 'ready');
  assert.ok(Array.isArray(connections.bindings));
  if (options.savedTeamBindings) {
    assertDesktopSavedTeamBindingsMode(mode);
    const { handleId, original } = options.savedTeamBindings;
    assert.notEqual(handleId, fixture.handleId);
    assert.equal(original.length, options.savedTeamBindings.executionHandleId ? 3 : 2);
    assert.deepEqual(connections.bindings.map(value => object(object(value).handle).handleId).sort(),
      [fixture.handleId, handleId, ...(options.savedTeamBindings.executionHandleId ? [options.savedTeamBindings.executionHandleId] : [])].sort(), 'exact original fixture and created Team handles');
    for (const retained of original) {
      const matches: unknown[] = connections.bindings.filter(value =>
        object(object(value).handle).handleId === object(retained.handle).handleId);
      assert.equal(matches.length, 1); assert.deepEqual(matches[0], retained);
    }
  } else {
    assert.equal(connections.bindings.length, ['task-board-cross-team-ui', 'cross-team-ui'].includes(mode)
      ? 3 : mode === 'native-next-prompt-mixed-ui' ? 2 : 1);
  }
  const binding = object(connections.bindings.find((value) => object(object(value).handle).handleId === fixture.handleId));
  assert.deepEqual(binding.handle, { handleId: fixture.handleId });
  assert.deepEqual(Object.keys(binding).sort(), ['handle', 'label', 'members', 'ownerResourceRef', 'teamResourceRef']);
  assert.match(String(binding.ownerResourceRef), /^[a-f0-9]{64}$/);
  assert.match(String(binding.teamResourceRef), /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  evidence.compiledBundleHashesAfterStartup = packed ? { appAsar: { path: packed.appAsar, sha256: await fileDigest(packed.appAsar) } } : await compiledBundleHashes(
    join(repo, 'dist-electron')
  );
  evidence.bundleProvenance =
    packed ? 'Actual captured packed executable/app.asar and candidate runtime census; no source bundle fallback' : 'Actual compiled main/preload JS bytes hashed after owned app startup; no claim of reproducible source-to-bundle rebuild';
  // Existing read-only API can witness Electron's native home resolution once
  // legacy config handlers are ready. Its absence is recorded without staging UI.
  try {
    const roots = object(
      await bounded(
        cdp.evaluate('window.electronAPI.config.getClaudeRootInfo()'),
        5000,
        'read safe root paths'
      )
    );
    evidence.homePathProof = roots;
    assert.equal(roots.resolvedPath, join(fixture.root, 'claude'));
    assert.equal(typeof roots.defaultPath, 'string');
    assert.equal(basename(String(roots.defaultPath)), '.claude');
    const canonicalDefault = join(await realpath(dirname(String(roots.defaultPath))), '.claude');
    const canonicalExpectedDefault = join(await realpath(join(fixture.root, 'home')), '.claude');
    assert.equal(canonicalDefault, canonicalExpectedDefault);
    evidence.homePathProof = { ...roots, canonicalDefaultPath: canonicalDefault };
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error;
    evidence.homePathProof = {
      unavailable: error instanceof Error ? error.message.slice(0, 1000) : 'unavailable',
    };
  }
}

/** Observer-only automatic successor: public Quit authority is the current verified TEST CDP, never a PID. */
export async function observePackedAppRelaunch(options: {
  app: ChildProcess; cdp: DesktopCdpPort; group: number; hostPid: number;
  packed: NonNullable<Packed>; fixture: Fixture; evidence: Evidence; repo: string; cdpLibrary: DesktopCdpLibrary;
}): Promise<void> {
  const { app, cdp, packed, fixture, evidence, repo, cdpLibrary } = options;
  const proof: Evidence = { status: 'UNKNOWN', scope: 'Automatic packed app.relaunch, observer-only successor and one guarded public Quit', successorNativeCustody: false, numericPidSignalsAuthorized: false, providerRootCleanupQualification: 'outside this observer-only app lifecycle scope' };
  evidence.packedAppRelaunch = proof;
  const leasePath = join(fixture.root, 'hoststore/.legacy-agent-host-writer.lock');
  const lease = async () => {
    try {
      const info = await lstat(leasePath); assert.ok(info.isFile() && !info.isSymbolicLink() && info.size <= 256);
      const match = /^([1-9][0-9]*)\n([0-9]+)\n([a-f0-9-]{36})\n$/.exec(await readFile(leasePath, 'utf8'));
      assert.ok(match); return { pid: Number(match[1]), token: match[3]!, dev: info.dev, ino: info.ino };
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  };
  const holderCensus: CdpListenerHolder[][] = []; proof.listenerHolderCensus = holderCensus; const cdpSources = macCdpListenerSources(selectedCdpPort);
  const recordHolders = (holders: CdpListenerHolder[]) => { if (holderCensus.length < 8) holderCensus.push(holders); };
  const listener = () => soleCdpListener(cdpSources, recordHolders);
  const identity = () => {
    const pid = listener(); assert.ok(pid && pid !== app.pid);
    const executablePath = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8', timeout: 3000 }).trim();
    assert.ok(executablePath === packed.executable, 'successor listener executable is not the captured candidate'); const executable = realpathSync(executablePath);
    const argv = command(pid); assert.ok(argv === `${packed.executable} --remote-debugging-port=${selectedCdpPort}`, 'successor argv differs from the original TEST invocation');
    return { pid, executable, argv, started: execFileSync('/bin/ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8', timeout: 3000 }).trim() };
  };
  let successor: DesktopCdpPort | undefined;
  try {
    assert.equal(app.exitCode, null); assert.equal(app.signalCode, null); assertOwnedCdpListener(options.group);
    const originalLease = await lease(); assert.ok(originalLease); assert.equal(originalLease.pid, options.hostPid); proof.originalLease = originalLease;
    const originalSessions = (await readDesktopNativeStopSessions(fixture.root)).filter(row => Array.isArray(row.inputs) && row.inputs.length > 0);
    assert.equal(originalSessions.length, 1); assert.ok(originalSessions.every(row => row.phase === 'closed' && row.custody === 'released')); proof.originalSessions = originalSessions;
    await writeFile(join(fixture.root, 'original-app-relaunch-intent.json'), JSON.stringify({ action: 'existing public app:relaunch once', originalAppPid: app.pid, originalHostPid: options.hostPid, originalLease }), { flag: 'wx', mode: 0o600 });
    proof.relaunchAttempted = true;
    try { await bounded(cdp.evaluate('window.electronAPI.windowControls.relaunch()'), 3000, 'one original public app relaunch'); proof.relaunchReply = 'acknowledged'; }
    catch { proof.relaunchReply = 'unconfirmed; original action is never repeated'; }
    await bounded(cdp.close(), 3000, 'disconnect original relaunch renderer').catch(() => undefined);
    const until = Date.now() + 180_000;
    while (app.exitCode === null && app.signalCode === null && Date.now() < until) await tick();
    proof.originalExit = { exitCode: app.exitCode, signalCode: app.signalCode, HostExitCode: 'unavailable', HostSignalCode: 'unavailable' };
    assert.equal(app.exitCode, 0, 'original captured app exits without a harness signal'); assert.equal(app.signalCode, null);
    assert.ok(!processTable().some(row => row.pid === options.hostPid), 'original Host must retire before successor qualification');
    const boundaryLease = await lease(); proof.leaseAfterOriginalExit = boundaryLease;
    assert.notEqual(boundaryLease?.token, originalLease.token, 'original writer token still published after shutdown; retain debt');
    // The successor is qualified only once it alone holds the port; extra holders are recorded.
    while (observeCdpListenerHolders(cdpSources, recordHolders).length !== 1 && Date.now() < until) await tick();
    assert.equal(await fileDigest(packed.executable), packed.executableSha256); assert.equal(await fileDigest(packed.appAsar), packed.appAsarSha256);
    const observed = identity(); proof.successorIdentity = { ...observed, observationOnly: true };
    const current = () => assert.deepEqual(identity(), observed, 'current successor listener remains the observed TEST process');
    let pages: Evidence[] = [];
    while (Date.now() < until) {
      current(); pages = (await getTargets()).filter(row => row.type === 'page' && typeof row.url === 'string' && row.url.split(/[?#]/u)[0] === packed.rendererUrl);
      assert.ok(pages.length <= 1); if (pages.length === 1) break; await tick();
    }
    assert.equal(pages.length, 1); assert.notEqual(pages[0]!.id, object(evidence.rendererTarget).id);
    successor = await bounded(cdpLibrary.CdpClient.connect(String(pages[0]!.webSocketDebuggerUrl)), 5000, 'connect observed successor');
    const homeExpression = `(async () => {
      if (document.readyState !== 'complete' || document.getElementById('splash') || !window.electronAPI?.config?.getClaudeRootInfo) return null;
      try { return await window.electronAPI.config.getClaudeRootInfo(); }
      catch (error) { if (/No handler registered for ['"]config:getClaudeRootInfo['"]/.test(String(error))) return null; throw error; }
    })()`;
    const controls = createDesktopUiControls(successor, { assertOwnedRenderer: current, step: () => undefined });
    const remainingStartupMs = Math.max(1, until - Date.now());
    const home = object(await bounded(controls.waitRead(homeExpression, 'successor preload/config readiness', remainingStartupMs), remainingStartupMs, 'successor TEST home before backend discovery'));
    assert.equal(home.resolvedPath, join(fixture.root, 'claude')); assert.equal(basename(String(home.defaultPath)), '.claude');
    assert.equal(join(await realpath(dirname(String(home.defaultPath))), '.claude'), join(await realpath(join(fixture.root, 'home')), '.claude'));
    proof.successorHomeBeforeBackend = home;
    const second: Evidence = { rendererTarget: { id: pages[0]!.id, url: pages[0]!.url } }; proof.successorBinding = second;
    await verifyCapturedDesktopBinding({ cdp: successor, mode: 'native-launch-ui', fixture, evidence: second, repo, packed, assertOwnedRenderer: current });
    assert.deepEqual(second.homePathProof, evidence.homePathProof); assert.deepEqual(object(second.discovery).bindings, object(evidence.discovery).bindings);
    const roots = object(second.homePathProof); assert.equal(roots.resolvedPath, join(fixture.root, 'claude'));
    assert.equal(roots.canonicalDefaultPath, join(await realpath(join(fixture.root, 'home')), '.claude'));
    const newLease = await lease(); assert.ok(newLease); assert.notEqual(newLease.token, originalLease.token); assert.notEqual(newLease.pid, originalLease.pid);
    const host = processTable().find(row => row.pid === newLease.pid); assert.ok(host && host.ppid === observed.pid); assert.equal(command(host.pid), `${fixture.node} ${fixture.hostEntry}`);
    proof.writerOrdering = { originalHostAbsent: true, originalLease, newExclusiveLease: newLease, rule: 'Existing no-replace PID/token publication forbids overlap; original release versus dead-owner recovery is not inferred from a missed absence sample' };
    current(); assert.deepEqual((await readDesktopNativeStopSessions(fixture.root)).filter(row => Array.isArray(row.inputs) && row.inputs.length > 0), originalSessions);
    const image = object(await successor.send('Page.captureScreenshot', { format: 'png', fromSurface: true }));
    await writeFile(join(fixture.root, 'ui-automatic-app-relaunch-successor.png'), Buffer.from(String(image.data), 'base64'), { flag: 'wx', mode: 0o600 });
    current(); assert.equal(String(await successor.evaluate('location.href')).split(/[?#]/u)[0], packed.rendererUrl);
    assert.equal(await fileDigest(packed.executable), packed.executableSha256); assert.equal(await fileDigest(packed.appAsar), packed.appAsarSha256);
    await writeFile(join(fixture.root, 'successor-public-quit-intent.json'), JSON.stringify({ action: 'current verified TEST successor public Quit once', observed }), { flag: 'wx', mode: 0o600 });
    current(); proof.successorQuitAttempted = true;
    try { await bounded(successor.evaluate('window.electronAPI.windowControls.close()'), 3000, 'one current successor guarded Quit'); proof.successorQuitReply = 'acknowledged'; }
    catch { proof.successorQuitReply = 'unconfirmed; no retry or signal'; }
    const closeUntil = Date.now() + 20_000;
    while (Date.now() < closeUntil && (listener() !== undefined || processTable().some(row => row.pid === observed.pid || row.pid === host.pid) || await lease())) await tick();
    proof.successorAbsence = { listenerAbsent: listener() === undefined, observedPidAbsent: !processTable().some(row => row.pid === observed.pid), HostPidAbsent: !processTable().some(row => row.pid === host.pid), writerLockAbsent: await lease() === null, exitCode: 'unavailable', signalCode: 'unavailable', naturalExitQualified: false };
    const absent = object(proof.successorAbsence); assert.ok(absent.listenerAbsent && absent.observedPidAbsent && absent.HostPidAbsent && absent.writerLockAbsent);
    const after = await readDesktopNativeStopSessions(fixture.root); assert.ok(after.every(row => row.phase === 'closed' && row.custody === 'released'));
    assert.deepEqual(after.filter(row => Array.isArray(row.inputs) && row.inputs.length > 0), originalSessions);
    proof.status = 'PASS';
  } catch (error) { proof.failure = error instanceof Error ? error.message.slice(0, 2000) : 'unknown successor'; throw error; }
  finally { await bounded(successor?.close() ?? Promise.resolve(), 3000, 'disconnect observed successor').catch(() => undefined); }
}

/** Existing final captured app/group cleanup; preserves original identity and signal gates. */
export async function cleanupCapturedDesktopApp(options: {
  app: ChildProcess;
  group: number;
  fixture: Pick<Fixture, 'node' | 'hostEntry'>;
  evidence: Evidence;
  appIdentity: string;
  hostPid: number | undefined;
  packedRelaunchMode: boolean; custody?: DesktopDevCustody;
}) {
  const { app, group, fixture, evidence, appIdentity, packedRelaunchMode, custody } = options;
  let hostPid = options.hostPid;
  let remaining: ProcessIdentity[] | null = null;
  let cleanupFailure: string | undefined;
  let capturedHostAbsent: boolean | null = null;
  try {
    // Yield for ChildProcess exit/reaping before inspecting a just-closed dev wrapper.
    await tick();
    const observationDeadline = Date.now() + 3000;
    if (evidence.quitRequested === true) {
      const initialExitCode = app.exitCode, initialSignalCode = app.signalCode;
      // Spend the original observation budget on the exact requested Quit first.
      // Synchronous ps reads can otherwise outrun this ChildProcess's exit event.
      while (app.exitCode === null && app.signalCode === null && Date.now() < observationDeadline)
        await tick();
      evidence.originalRequestedQuitExit = { initialExitCode, initialSignalCode,
        exitCode: app.exitCode, signalCode: app.signalCode };
    }
    remaining = group > 0 ? await settledGroupMembers(group, observationDeadline) : [];
    evidence.beforeHarnessCleanup = remaining;
    if (hostPid === undefined) {
      const hostCandidates = custody ? (() => { try { return groupMembers(custody.desktopGroup); } catch { return []; } })() : remaining;
      const hosts = hostCandidates.filter(
        (row) => command(row.pid) === `${fixture.node} ${fixture.hostEntry}`
      );
      if (hosts.length === 1) {
        hostPid = hosts[0]!.pid;
        evidence.hostChildOnFailure = {
          ...hosts[0],
          command: `${fixture.node} ${fixture.hostEntry}`,
          observedBeforeHarnessCleanup: true,
        };
      }
    }
    if (!packedRelaunchMode && appIdentity && hostPid !== undefined && remaining.length &&
        !remaining.some((row) => row.pid === group)) {
      const observed = await observeExitedAppGroup({ child: app, group, hostPid,
        initialMembers: remaining, deadline: observationDeadline });
      evidence.originalExitedGroup = observed;
      if (observed.settled) remaining = observed.remaining!;
    }
    if (remaining.length) {
      assert.ok(!packedRelaunchMode, 'observer-only app relaunch keeps UNKNOWN debt; no old-group signal or retry');
      // A numeric PGID alone never authorizes signaling after its leader exits.
      assert.ok(
        appIdentity && remaining.some((row) => row.pid === group),
        'captured leader absent; retain cleanup debt without signaling'
      );
      const observedIdentity = execFileSync('/bin/ps', ['-p', String(group), '-o', 'lstart=,command='], {
        encoding: 'utf8', timeout: 3000,
      }).trim();
      if (observedIdentity !== appIdentity && hostPid !== undefined) {
        const reaped = await observeOriginalAppReap({ child: app, group, hostPid,
          initialMembers: remaining, expectedIdentity: appIdentity, observedIdentity,
          deadline: observationDeadline });
        evidence.originalAppReap = reaped;
        if (reaped.settled) remaining = reaped.remaining!;
      }
      if (remaining.length) {
        let originalZombie = false;
        if (observedIdentity !== appIdentity) {
          // Keep the original fail-closed signal boundary even for macOS's
          // defunct rendering: a leader is eligible only if its start time,
          // parent, process group and actual Z state still match this child.
          const state = execFileSync(
            '/bin/ps', ['-p', String(group), '-o', 'stat='],
            { encoding: 'utf8', timeout: 3000 }
          ).trim();
          originalZombie = isCapturedOriginalNodeZombie({
            expectedIdentity: appIdentity,
            observedIdentity,
            state,
            childPid: app.pid,
            group,
            leader: groupMembers(group).find((entry) => entry.pid === group),
            parentPid: process.pid,
          });
          if (originalZombie) {
            evidence.originalZombieGuard = { group, state, status: 'verified-original-zombie' };
          }
        }
        assert.ok(
          observedIdentity === appIdentity || originalZombie,
          'captured invocation identity remains current'
        );
        let groupSignalPermissionError: unknown;
        try {
          process.kill(-group, 'SIGTERM');
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === 'EPERM') {
            // On macOS a group of exiting/zombie descendants may reject killpg.
            // Never infer success from EPERM or send a second, broader signal.
            // Only a fresh complete group-absence census can clear this debt.
            groupSignalPermissionError = error;
            evidence.originalGroupSignal = 'EPERM: observing actual group absence';
          } else if (code !== 'ESRCH') {
            throw error;
          }
        }
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline && (remaining = groupMembers(group)).length) await tick();
        if (groupSignalPermissionError) {
          if (remaining.length > 0) throw groupSignalPermissionError;
          evidence.originalGroupSignal = 'EPERM followed by verified full group absence';
        }
      }
    }
    custody?.assertAbsent();
    capturedHostAbsent =
      hostPid === undefined ? null : !processTable().some((row) => row.pid === hostPid);
  } catch (error) {
    cleanupFailure =
      error instanceof Error ? error.message.slice(0, 4000) : 'unclassified cleanup failure';
  }
  return { remaining, cleanupFailure, capturedHostAbsent, hostPid };
}

/** Original guarded same-profile cold startup. The caller immediately retains every new ChildProcess. */
export async function restartCapturedDesktopApp(options: {
  app: ChildProcess; cdp: DesktopCdpPort; group: number; fixture: Fixture; repo: string; mode: string;
  evidence: Evidence; cdpLibrary: DesktopCdpLibrary; custody?: DesktopDevCustody;
  provider: 'claude' | 'codex' | 'opencode';
  model: { observations: readonly unknown[]; failures: readonly string[] };
  boundary: 'resume-after-stop' | 'extensions-before-launch' | 'settings-saved-before-launch' | 'live-membership-after-stop';
  createdHandleId?: string; createdProject?: DesktopProjectBindingCapture;
  afterOriginalSettingsQuit?(): Promise<void>;
  afterOriginalMembershipQuit?(): Promise<void>;
  checkpointUpgrade?: DesktopClaudeCheckpointUpgrade;
  markQuitRequested(): void;
  adoptRenderer(cdp: DesktopCdpPort | undefined, hostPid?: number, custody?: DesktopDevCustody): void;
  spawnNext(fixture: Fixture): { app: ChildProcess; group: number; identity: string; invocation: readonly string[];
    custody?: DesktopDevCustody; spawnError(): boolean };
}): Promise<DesktopCdpPort> {
  const { app, cdp, group, fixture, repo, mode, evidence, provider, model, cdpLibrary } = options;
  const settings = options.boundary === 'settings-saved-before-launch';
  const extensions = options.boundary === 'extensions-before-launch';
  const membership = options.boundary === 'live-membership-after-stop';
  const initial = extensions || settings;
  if (options.checkpointUpgrade) {
    assert.equal(membership, false);
    assert.equal(initial, false); assert.equal(provider, 'claude');
    assert.equal(options.checkpointUpgrade.kind, 'same-owner-claude-checkpoint');
    assert.equal(options.checkpointUpgrade.original, fixture);
  }
  assert.equal(mode, settings || membership ? 'native-mixed-create-launch-ui' : initial ? 'native-launch-ui' : 'native-resume-ui');
  if (settings || membership) {
    assert.ok(options.createdHandleId && (membership ? options.afterOriginalMembershipQuit : options.afterOriginalSettingsQuit));
    assert.notEqual(options.createdHandleId, fixture.handleId);
  } else {
    assert.equal(options.createdHandleId, undefined);
    assert.equal(options.afterOriginalSettingsQuit, undefined);
  }
  if (membership) {
    assert.equal(process.env.LEGACY_DESKTOP_MIXED_MEMBERSHIP_UI, '1'); assert.equal(provider, 'opencode');
    assert.equal(options.afterOriginalSettingsQuit, undefined);
  } else { assert.equal(options.afterOriginalMembershipQuit, undefined); assert.equal(options.createdProject, undefined); }
  if (extensions) {
    assert.equal(process.env.LEGACY_DESKTOP_EXTENSIONS_CONSUMPTION_UI, '1');
    assert.equal(provider, 'claude');
  }
  const hosts = groupMembers(group).filter(row => command(row.pid) === fixture.node + ' ' + fixture.hostEntry);
  assert.equal(hosts.length, 1, 'capture original Host before guarded cold startup Quit');
  const originalHost = hosts[0]!;
  options.adoptRenderer(cdp, originalHost.pid, options.custody);
  const proof: Evidence = { status: 'INCOMPLETE', provider,
    scope: membership ? 'Guarded same-profile cold history after Add, Remove, Restore and exact Team Stop'
      : settings ? 'Guarded same-profile cold startup after Settings and one saved Team, before native Launch'
      : initial ? 'Guarded same-profile cold startup after extension/skill mutations, before any native Launch'
      : 'Guarded app Quit and captured same-profile cold startup before explicit Resume',
    firstEpoch: { app: evidence.app, startup: evidence.startup, startupOutcome: evidence.startupOutcome,
      rendererTarget: evidence.rendererTarget, compiledBundleHashesAfterStartup: evidence.compiledBundleHashesAfterStartup,
      discovery: evidence.discovery, homePathProof: evidence.homePathProof, host: originalHost } };
  evidence[membership ? 'coldMembershipBoundary' : settings ? 'coldSettingsBoundary' : initial ? 'coldExtensionBoundary' : 'coldResumeBoundary'] = proof;
  let savedTeamBindings: { handleId: string; executionHandleId?: string; original: readonly Evidence[] } | undefined;
  if (settings || membership) {
    const observed = await readRendererBackendConnections(cdp);
    assert.equal(observed.kind, 'read');
    const selected = object(observed.kind === 'read' ? observed.value : undefined);
    assert.equal(selected.state, 'ready');
    assert.ok(Array.isArray(selected.bindings));
    const bindings = selected.bindings.map(object);
    if (membership) {
      assert.ok(options.createdProject); assert.equal(options.createdProject.logicalHandleId, options.createdHandleId);
      assertDesktopMembershipProjectBindings(bindings, fixture.handleId, options.createdProject);
    } else {
      assert.deepEqual(bindings.map(row => object(row.handle).handleId).sort(),
        [fixture.handleId, options.createdHandleId!].sort());
      for (const row of bindings) {
        const seed = object(row.handle).handleId === fixture.handleId;
        assert.deepEqual(Object.keys(row).sort(), ['handle', 'label', 'members', 'ownerResourceRef', 'teamResourceRef', ...(!seed ? ['projectContextMode'] : [])].sort());
        if (!seed) assert.equal(row.projectContextMode, 'per_project');
        assert.match(String(row.ownerResourceRef), /^[a-f0-9]{64}$/);
        assert.match(String(row.teamResourceRef), /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
        assert.deepEqual(Object.keys(object(row.handle)), ['handleId']);
        assert.equal(typeof row.label, 'string');
        assert.ok(Array.isArray(row.members));
        assert.equal(row.members.length, seed ? 1 : 3);
        const memberIds = row.members.map(value => {
          const member = object(value);
          assert.deepEqual(Object.keys(member).sort(), ['label', 'memberId']);
          assert.equal(typeof member.memberId, 'string');
          assert.equal(typeof member.label, 'string');
          return member.memberId;
        });
        assert.equal(new Set(memberIds).size, memberIds.length);
      }
      assert.equal(bindings[0]!.ownerResourceRef, bindings[1]!.ownerResourceRef);
      assert.notEqual(bindings[0]!.teamResourceRef, bindings[1]!.teamResourceRef);
    }
    savedTeamBindings = { handleId: options.createdHandleId!, ...(membership ? { executionHandleId: options.createdProject!.executionHandleId } : {}), original: structuredClone(bindings) };
    proof.originalSavedTeamBindings = savedTeamBindings.original;
  }
  const readSessions = () => readDesktopNativeStopSessions(fixture.root).catch(
    (error: NodeJS.ErrnoException & { path?: string }) => {
      if (initial && error.code === 'ENOENT' && error.path === join(fixture.root, 'hoststore/runtime-sessions'))
        return [];
      throw error;
    });
  const before = await readSessions();
  const sources = before.filter(row => Array.isArray(row.inputs) && row.inputs.length === 1);
  const profile = object(JSON.parse(await readFile(fixture.profilePath, 'utf8')));
  const definition = object((profile.teams as unknown[])[0]);
  if (initial || membership) assert.equal((definition.members as unknown[]).length, 1);
  else assert.equal(sources.length, 1);
  const member = object(initial || membership ? (definition.members as unknown[])[0]
    : (definition.members as unknown[]).find(value =>
      object(value).memberId === object(sources[0]!.binding).memberId));
  const { teamName: _teamName, ...descriptorBinding } = object(member.delivery);
  const assertNeverOpened = (row: Evidence) => {
    assert.deepEqual(row.binding, descriptorBinding);
    assert.deepEqual(row.inputs, []); assert.deepEqual(row.interactions, []);
    assert.equal(row.config, null); assert.equal(row.openFingerprint, null); assert.equal(row.nativeReady, false);
  };
  let membershipHistory: Evidence | undefined;
  const readMembershipHistory = async () => {
    assert.ok(options.createdProject);
    const original = readDesktopProjectExecutionState(fixture, 'test-created-native-mixed',
      join(fixture.root, 'workspace'), options.createdProject);
    const directory = join(fixture.root, 'hoststore/teams', original.binding.teamName, '.host-owner');
    const read = async (path: string) => {
      const stat = await lstat(path); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1024 * 1024);
      const bytes = await readFile(path); assert.equal(bytes.length, stat.size); return object(JSON.parse(bytes.toString('utf8')));
    };
    const state = await read(join(directory, 'state.json'));
    assert.deepEqual(state, original, 'same original captured project execution');
    assert.ok(Array.isArray(state.runtimeCaptures) && state.runtimeCaptures.length === 1);
    assert.ok(Array.isArray(state.rosterCommands) && Array.isArray(state.members) && state.members.length === 3);
    const commands = state.rosterCommands.map(object).filter(row => row.liveMembership !== undefined);
    assert.equal(commands.length, 3);
    assert.deepEqual(commands.map(row => object(object(row.liveMembership).delta).kind), ['add', 'remove', 'restore']);
    assert.ok(commands.every(row => object(row.liveMembership).phase === 'completed'));
    const launch = await read(join(directory, 'launches', runtimeDigest(object(state.runtimeCaptures[0]).launchId) + '.json'));
    return { members: state.members, removedMembers: state.removedMembers ?? [], runtimeCaptures: state.runtimeCaptures,
      rosterCommands: state.rosterCommands, launch };
  };
  if (membership) {
    membershipHistory = await readMembershipHistory();
    const allocated = before.filter(row => row.config !== null), never = before.filter(row => row.config === null);
    assert.equal(allocated.length, 4); assert.ok(never.length <= 1); never.forEach(assertNeverOpened);
    assert.ok(allocated.every(row => row.phase === 'closed' && row.custody === 'released' && row.openFingerprint));
    const carol = (membershipHistory.members as unknown[]).map(object).filter(row => row.name === 'carol');
    assert.equal(carol.length, 1);
    const targets = allocated.filter(row => object(row.binding).memberId === carol[0]!.memberId);
    assert.equal(targets.length, 2); assert.equal(sources.length, 2);
    assert.equal(new Set(targets.map(row => runtimeDigest(row.binding))).size, 2);
    assert.equal(new Set(targets.map(row => object(row.config).sessionId)).size, 2);
    for (const row of allocated) {
      assert.ok(Array.isArray(row.inputs)); const target = targets.includes(row);
      assert.equal(row.inputs.length, target ? 1 : 0);
      if (target) { assert.equal(object(row.inputs[0]).phase, 'terminal'); assert.equal(object(row.inputs[0]).terminal, 'succeeded'); }
    }
    proof.originalHistoryDigest = runtimeDigest(membershipHistory);
  } else if (initial) {
    assert.ok(before.length <= 1, 'only the never-opened original static descriptor may exist');
    for (const row of before) assertNeverOpened(row);
    // Completed management mutations may be followed by finite metadata reads.
    // No Runtime session/input is opened; original Quit below must close the entire captured group.
    assert.equal(sources.length, 0);
  } else {
    assert.ok(before.length > 0 && before.every(row => row.phase === 'closed' && row.custody === 'released'));
    assert.equal(sources.length, 1);
    assert.equal(object(sources[0]!.binding).memberId, member.memberId);
  }
  const originalCheckpoint = initial || membership ? undefined : await checkpoint(fixture.root, sources[0]!, provider);
  if (originalCheckpoint) proof.beforeQuitCheckpoint = { reference: originalCheckpoint.payload.reference,
    payloadFileSha256: originalCheckpoint.payloadFileSha256, historySha256: originalCheckpoint.historySha256 };
  if (options.checkpointUpgrade) {
    assert.ok(originalCheckpoint);
    await options.checkpointUpgrade.beforeQuit(sources[0]!, originalCheckpoint);
  }
  const managementRecords = async () => {
    const directory = join(fixture.root, 'hoststore/management-commands');
    const names = (await readdir(directory)).filter(name => /^[a-f0-9]{64}\.json$/u.test(name)).sort();
    assert.ok(names.length <= 16);
    return Promise.all(names.map(async name => ({ name, sha256: await fileDigest(join(directory, name)) })));
  };
  const originalMutations = extensions ? await managementRecords() : undefined;
  if (originalMutations) assert.equal(originalMutations.length, 4, 'one plugin install and three skill mutations');
  const bundleDirectory = join(fixture.root, membership ? 'cold-membership-epoch1-bundles' : settings ? 'cold-settings-epoch1-bundles'
    : initial ? 'cold-extension-epoch1-bundles' : 'cold-resume-epoch1-bundles');
  const bundlePins = evidence.compiledBundleHashesAfterStartup;
  assert.ok(Array.isArray(bundlePins) && bundlePins.length > 0 && bundlePins.length <= 4096);
  for (const raw of bundlePins) {
    const pin = object(raw), relative = String(pin.path), sha = String(pin.sha256);
    assert.ok(!relative.startsWith('/') && !relative.split('/').includes('..'));
    assert.match(relative, /\.(?:cjs|js)$/); assert.match(sha, /^[a-f0-9]{64}$/);
    const source = join(repo, 'dist-electron', relative), target = join(bundleDirectory, relative);
    assert.equal(await fileDigest(source), sha);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await copyFile(source, target, constants.COPYFILE_EXCL);
    assert.equal(await fileDigest(target), sha); assert.equal(await fileDigest(source), sha);
  }
  proof.epoch1BundleSnapshot = { directory: bundleDirectory, files: bundlePins };
  assert.equal(model.observations.length, membership ? 4 : initial ? 0 : 8);
  assertOwnedCdpListener(group);
  options.markQuitRequested(); // One original public Quit, fenced before its uncertain reply.
  const quitObservation: Evidence = { attempted: true }; proof.firstQuit = quitObservation;
  try {
    await bounded(cdp.evaluate('window.electronAPI.windowControls.close()'), 3000, 'original same-profile Quit');
    quitObservation.reply = 'acknowledged';
  } catch (error) {
    quitObservation.reply = 'unconfirmed';
    quitObservation.reason = /timed out/i.test(String(error)) ? 'timeout' : 'closed-or-rejected';
  }
  const until = Date.now() + 30_000;
  while (Date.now() < until && (app.exitCode === null || processTable().some(row => row.pgid === group || row.pgid === options.custody?.launcherGroup))) await tick();
  options.custody?.assertAbsent();
  const remaining = groupMembers(group), hostAbsent = !processTable().some(row => row.pid === originalHost.pid);
  const writerReleased = await lstat(join(fixture.root, 'hoststore/.legacy-agent-host-writer.lock'))
    .then(() => false, (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return true; throw error; });
  proof.firstCleanup = { appExitCode: app.exitCode, appSignalCode: app.signalCode,
    remaining, capturedHostAbsent: hostAbsent, writerLockReleased: writerReleased };
  assert.equal(app.exitCode, 0, 'captured app exits normally before second spawn');
  assert.equal(app.signalCode, null);
  assert.deepEqual(remaining, [], 'no group cleanup fallback before cold startup');
  assert.equal(hostAbsent, true); assert.equal(writerReleased, true);
  if (!initial && !membership) {
    await observeDesktopMetadataClose(fixture.root, evidence, true);
    assertFirstResumeMetadataAbsent(evidence);
  }
  const postQuit = await readSessions();
  if (!initial) for (const original of before.filter(row => !membership || row.config !== null)) {
    const matches = postQuit.filter(row => isDeepStrictEqual(row.binding, original.binding));
    assert.equal(matches.length, 1); assert.deepEqual(matches[0], original);
  }
  const added = initial ? postQuit : membership ? postQuit.filter(row => !before.some(original =>
    original.config !== null && isDeepStrictEqual(row.binding, original.binding))) : postQuit.filter(row =>
    !before.some(original => isDeepStrictEqual(row.binding, original.binding)));
  assert.ok(added.length <= 1, 'only one exact static descriptor tombstone may be added');
  for (const row of added) {
    assertNeverOpened(row);
    assert.equal(row.phase, 'closed'); assert.equal(row.custody, 'released'); assert.equal(row.sealed, true);
  }
  assert.equal(model.observations.length, membership ? 4 : initial ? 0 : 8, 'Quit cannot release a native input');
  if (settings) await options.afterOriginalSettingsQuit!();
  if (membership) {
    assert.deepEqual(await readMembershipHistory(), membershipHistory);
    await options.afterOriginalMembershipQuit!();
  }
  await bounded(cdp.close(), 3000, 'disconnect original renderer');
  options.adoptRenderer(undefined);
  assert.equal(await portOccupied(), false);
  for (const [path, sha] of [[fixture.node, fixture.pins.nodeSha256], [fixture.hostEntry, fixture.pins.hostEntrySha256],
    [fixture.profilePath, fixture.pins.profileSha256], [fixture.descriptorPath, fixture.pins.descriptorSha256]])
    assert.equal(await fileDigest(path!), sha, 'same captured fixture pin before cold startup');
  const second: Evidence = { status: 'INCOMPLETE' }; proof.secondEpoch = second;
  const nextFixture = options.checkpointUpgrade ? await options.checkpointUpgrade.afterOriginalQuit() : fixture;
  const next = options.spawnNext(nextFixture); // Caller adopts before any fallible startup observation.
  assert.ok(next.group > 0 && next.group !== group);
  second.app = { pid: next.app.pid, processGroup: next.group, identity: next.identity, invocation: next.invocation };
  const connected = await connectCapturedDesktopApp({
    app: next.app, group: next.group, spawnError: next.spawnError, packed: undefined, cdpLibrary, evidence: second, custody: next.custody });
  options.adoptRenderer(connected.cdp, undefined, next.custody);
  await attachRendererDiagnostics(connected.cdp, String(connected.target.url), second, {
    remainingMs: connected.startupBudgetMs - (performance.now() - connected.startupStarted),
    assertOwnedRenderer: () => { next.custody?.assertLive(); assertOwnedCdpListener(connected.group); } });
  await verifyCapturedDesktopBinding({ cdp: connected.cdp, group: connected.group, custody: next.custody, mode, fixture: nextFixture, evidence: second,
    repo, packed: undefined, ...(savedTeamBindings ? { savedTeamBindings } : {}) });
  const currentHosts = groupMembers(connected.group).filter(row => command(row.pid) === nextFixture.node + ' ' + nextFixture.hostEntry);
  assert.equal(currentHosts.length, 1, 'one new standalone Host after cold discovery');
  assert.notEqual(currentHosts[0]!.pid, originalHost.pid);
  options.adoptRenderer(connected.cdp, currentHosts[0]!.pid, next.custody); second.host = currentHosts[0];
  assert.deepEqual(await readSessions(), postQuit);
  if (originalCheckpoint) {
    const cold = await checkpoint(fixture.root, sources[0]!, provider);
    assert.equal(cold.payloadFileSha256, originalCheckpoint.payloadFileSha256);
    assert.equal(cold.historySha256, originalCheckpoint.historySha256);
    second.checkpointAndHistoryUnchanged = true;
  }
  if (originalMutations) {
    assert.deepEqual(await managementRecords(), originalMutations);
    second.originalMutationRecordsUnchanged = originalMutations;
  }
  if (membership) {
    assert.deepEqual(await readMembershipHistory(), membershipHistory);
    second.originalHistoryDigest = runtimeDigest(membershipHistory);
  }
  assert.equal(model.observations.length, membership ? 4 : initial ? 0 : 8, 'cold startup cannot release a prompt');
  assert.deepEqual(model.failures, []);
  if (options.checkpointUpgrade) {
    assert.deepEqual(object(second.discovery).bindings, object(object(proof.firstEpoch).discovery).bindings);
    await options.checkpointUpgrade.afterColdDiscovery();
    proof.originalBindingRetained = true;
  }
  second.status = 'PASS'; proof.status = 'PASS';
  return connected.cdp;
}
