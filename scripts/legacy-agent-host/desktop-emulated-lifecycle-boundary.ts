import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { fileDigest } from './desktop-backend-fixture.ts';
import { assertOwnedCdpListener, command, groupMembers, portOccupied, processTable } from './desktop-backend-observations.ts';
import { connectCapturedDesktopApp, verifyCapturedDesktopBinding } from './desktop-captured-app.ts';
import { readDesktopEmulatedRuntimeEffects, observeDesktopEmulatedRuntimeCleanup, verifyDesktopEmulatedRuntimeFixture } from './desktop-emulated-runtime-fixture.ts';
import { FINITE_IMPORT_MODE, FINITE_MIXED_SOURCE_KIND, finiteMixedSavedImportSelected, finiteImportJson, readFiniteMixedImportedProduct } from './desktop-finite-stopped-import-fixture.ts';
import { stoppedImportSourceBytes } from './desktop-stopped-import-fixture.ts';
import { lifecycleRows, readEmulatedClaudeCheckpoint, readEmulatedLifecycleProduct } from './desktop-emulated-lifecycle-records.ts';
import { readDesktopNativeStopSessions } from './desktop-native-stop-fixture.ts';
import { bounded } from './desktop-proof-bounds.ts';
import { json, record } from './desktop-resume-records.ts';
import { attachRendererDiagnostics } from './desktop-team-ui-smoke.ts';
import type { ChildProcess } from 'node:child_process';
import type { DesktopDevCustody } from './desktop-dev-custody.ts';
import type { DesktopCdpLibrary, DesktopCdpPort } from './desktop-captured-app.ts';
import type { EmulatedLifecycleFixture, EmulatedLifecycleRow } from './desktop-emulated-lifecycle-records.ts';

/** Real app/Host retirement and a second captured Electron epoch; never a renderer-only reload. */
export async function restartDesktopEmulatedRuntimeApp(options: {
  app: ChildProcess; cdp: DesktopCdpPort; group: number; custody?: DesktopDevCustody; fixture: EmulatedLifecycleFixture;
  repo: string; mode: string; evidence: EmulatedLifecycleRow; cdpLibrary: DesktopCdpLibrary;
  markQuitRequested(): void;
  adoptRenderer(cdp: DesktopCdpPort | undefined, hostPid?: number, custody?: DesktopDevCustody): void;
  spawnNext(fixture: EmulatedLifecycleFixture): { app: ChildProcess; group: number; identity: string;
    invocation: readonly string[]; spawnError(): boolean; custody?: DesktopDevCustody };
}): Promise<DesktopCdpPort> {
  const { app, cdp, group, fixture, repo, mode, evidence, cdpLibrary } = options;
  if (mode === FINITE_IMPORT_MODE && finiteMixedSavedImportSelected()) return restartFiniteMixedImport(options);
  assert.equal(mode, 'emulated-claude-lifecycle-ui');
  assert.equal(fixture.emulatedRuntime.provider, 'claude'); assert.equal(fixture.emulatedRuntime.variant, 'lifecycle');
  await verifyDesktopEmulatedRuntimeFixture(fixture);
  options.custody?.assertLive(); assertOwnedCdpListener(group);
  const hosts = groupMembers(group).filter(row => command(row.pid) === `${fixture.node} ${fixture.hostEntry}`);
  assert.equal(hosts.length, 1); const originalHost = hosts[0]!;
  options.adoptRenderer(cdp, originalHost.pid, options.custody);
  const before = await readDesktopNativeStopSessions(fixture.root);
  const sources = before.filter(row => lifecycleRows(row.inputs).length > 0);
  assert.equal(sources.length, 1);
  const source = sources[0]!;
  assert.equal(source.phase, 'closed'); assert.equal(source.custody, 'released');
  assert.equal(lifecycleRows(source.inputs).length, 1);
  assert.equal(lifecycleRows(source.inputs)[0]!.terminal, 'succeeded');
  const originalCheckpoint = await readEmulatedClaudeCheckpoint(fixture, source);
  const product = await readEmulatedLifecycleProduct(fixture);
  const effects = await readDesktopEmulatedRuntimeEffects(fixture);
  const inputs = effects.filter(row => row.event === 'input');
  const proof: EmulatedLifecycleRow = { status: 'INCOMPLETE', provider: 'claude', nativeQualification: false,
    scope: 'Original guarded Quit and captured same-profile cold startup with peer-written provider history',
    firstEpoch: { app: evidence.app, rendererTarget: evidence.rendererTarget, host: originalHost,
      discovery: evidence.discovery, compiledBundleHashesAfterStartup: evidence.compiledBundleHashesAfterStartup },
    beforeQuitCheckpoint: { reference: originalCheckpoint.payload.reference,
      payloadFileSha256: originalCheckpoint.payloadFileSha256, historySha256: originalCheckpoint.historySha256 } };
  evidence.emulatedColdResumeBoundary = proof;
  const bundlePins = lifecycleRows(evidence.compiledBundleHashesAfterStartup);
  assert.ok(bundlePins.length > 0 && bundlePins.length <= 4096);
  const directory = join(fixture.root, 'emulated-cold-resume-epoch1-bundles');
  for (const pin of bundlePins) {
    const relative = String(pin.path), sha = String(pin.sha256);
    assert.ok(!relative.startsWith('/') && !relative.split('/').includes('..'));
    assert.match(relative, /\.(?:cjs|js)$/); assert.match(sha, /^[a-f0-9]{64}$/);
    const original = join(repo, 'dist-electron', relative), target = join(directory, relative);
    assert.equal(await fileDigest(original), sha); await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await copyFile(original, target, constants.COPYFILE_EXCL); assert.equal(await fileDigest(target), sha);
  }
  proof.epoch1BundleSnapshot = { directory, files: bundlePins };
  const quit: EmulatedLifecycleRow = { attempted: true }; proof.firstQuit = quit;
  options.custody?.assertLive(); options.markQuitRequested();
  try { await bounded(cdp.evaluate('window.electronAPI.windowControls.close()'), 3000, 'original finite-peer cold-boundary Quit'); quit.reply = 'acknowledged'; }
  catch (error) { quit.reply = 'unconfirmed'; quit.reason = /timed out/i.test(String(error)) ? 'timeout' : 'closed-or-rejected'; }
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && (app.exitCode === null || groupMembers(group).length || (options.custody && groupMembers(options.custody.launcherGroup).length)))
    await new Promise<void>(resolve => setTimeout(resolve, 100));
  assert.equal(app.exitCode, 0); assert.equal(app.signalCode, null);
  assert.deepEqual(groupMembers(group), []); assert.equal(processTable().some(row => row.pid === originalHost.pid), false);
  await assert.rejects(lstat(join(fixture.root, 'hoststore/.legacy-agent-host-writer.lock')), { code: 'ENOENT' });
  const cleanup = await observeDesktopEmulatedRuntimeCleanup(fixture);
  assert.equal(cleanup.absent, true, 'original Host releases every captured detached peer before the next epoch');
  proof.firstCleanup = { appExitCode: app.exitCode, appSignalCode: app.signalCode,
    remaining: [], capturedHostAbsent: true, writerLockReleased: true, peerCleanup: cleanup };
  const afterQuit = await readDesktopNativeStopSessions(fixture.root);
  const retained = afterQuit.filter(row => isDeepStrictEqual(row.binding, source.binding));
  assert.deepEqual(retained, [source]);
  const profile = await json(fixture.profilePath), definition = record(lifecycleRows(profile.teams)[0]);
  const member = lifecycleRows(definition.members).find(row => row.memberId === 'alice-id')!;
  assert.ok(member, 'original fixture member remains present');
  const predecessors = afterQuit.filter(row => !isDeepStrictEqual(row.binding, source.binding));
  assert.ok(predecessors.length <= 1, 'only the exact original static descriptor can gain a tombstone on Quit');
  for (const row of predecessors) {
    const { teamName: _teamName, ...descriptorBinding } = record(member.delivery);
    assert.deepEqual(row.binding, descriptorBinding);
    assert.deepEqual(row.inputs, []); assert.equal(row.config, null);
    assert.equal(row.phase, 'closed'); assert.equal(row.custody, 'released');
    assert.equal(row.openFingerprint, null); assert.equal(row.nativeReady, false); assert.equal(row.sealed, true);
  }
  assert.deepEqual(await readEmulatedLifecycleProduct(fixture), product);
  assert.deepEqual((await readDesktopEmulatedRuntimeEffects(fixture)).filter(row => row.event === 'input'), inputs);
  await bounded(cdp.close(), 3000, 'disconnect original finite-peer renderer'); options.adoptRenderer(undefined);
  assert.equal(await portOccupied(), false); await verifyDesktopEmulatedRuntimeFixture(fixture);
  const second: EmulatedLifecycleRow = { status: 'INCOMPLETE' }; proof.secondEpoch = second;
  options.custody?.assertAbsent();
  const next = options.spawnNext(fixture);
  assert.ok(next.group > 0 && next.group !== group);
  second.app = { pid: next.app.pid, processGroup: next.group, identity: next.identity, invocation: next.invocation };
  const connected = await connectCapturedDesktopApp({ app: next.app, group: next.group,
    custody: next.custody, spawnError: next.spawnError, packed: undefined, cdpLibrary, evidence: second });
  options.adoptRenderer(connected.cdp, undefined, next.custody);
  await attachRendererDiagnostics(connected.cdp, String(connected.target.url), second, {
    remainingMs: connected.startupBudgetMs - (performance.now() - connected.startupStarted),
    assertOwnedRenderer: () => { next.custody?.assertLive(); assertOwnedCdpListener(connected.group); } });
  next.custody?.assertLive();
  await verifyCapturedDesktopBinding({ cdp: connected.cdp, group: connected.group, custody: next.custody, mode, fixture, evidence: second, repo, packed: undefined });
  const currentHosts = groupMembers(connected.group).filter(row => command(row.pid) === `${fixture.node} ${fixture.hostEntry}`);
  assert.equal(currentHosts.length, 1); assert.notEqual(currentHosts[0]!.pid, originalHost.pid);
  options.adoptRenderer(connected.cdp, currentHosts[0]!.pid, next.custody); second.host = currentHosts[0];
  assert.deepEqual(await readDesktopNativeStopSessions(fixture.root), afterQuit);
  assert.deepEqual(await readEmulatedLifecycleProduct(fixture), product);
  const cold = await readEmulatedClaudeCheckpoint(fixture, source);
  assert.equal(cold.payloadFileSha256, originalCheckpoint.payloadFileSha256);
  assert.equal(cold.historySha256, originalCheckpoint.historySha256);
  const coldEffects = await readDesktopEmulatedRuntimeEffects(fixture);
  assert.deepEqual(coldEffects.filter(row => row.event === 'input'), inputs);
  assert.deepEqual(coldEffects.filter(row => row.event === 'mcp-connected'), effects.filter(row => row.event === 'mcp-connected'));
  assert.deepEqual(record(second.discovery).bindings, record(evidence.discovery).bindings);
  assert.deepEqual(second.compiledBundleHashesAfterStartup, bundlePins);
  second.checkpointAndHistoryUnchanged = true; second.originalProductUnchanged = true;
  second.runtimeAllocations = 0; second.promptReplays = 0; second.status = 'PASS'; proof.status = 'PASS';
  return connected.cdp;
}


/** Same owned app lifecycle, explicitly read-only mixed saved-source branch; no runtime adoption. */
async function restartFiniteMixedImport(options: Parameters<typeof restartDesktopEmulatedRuntimeApp>[0]): Promise<DesktopCdpPort> {
  const { app, cdp, group, fixture, repo, mode, evidence, cdpLibrary } = options;
  const assertNoRuntimeLaunches = (rows: readonly Record<string, unknown>[]) =>
    assert.deepEqual(
      rows.filter((row) => row.event === 'launch' && row.role === 'runtime'),
      [],
      'read-only mixed import must not launch any Runtime peer'
    );
  assert.equal(mode, FINITE_IMPORT_MODE); assert.equal(finiteMixedSavedImportSelected(), true);
  const seed = await finiteImportJson(join(fixture.root, 'finite-stopped-import-seed.json'));
  assert.equal(seed.sourceKind, FINITE_MIXED_SOURCE_KIND); assert.equal(seed.sourceRuntimeAllocations, 0);
  const before = await readFiniteMixedImportedProduct(fixture.root, seed);
  const initialEffects = await readDesktopEmulatedRuntimeEffects(fixture);
  assertNoRuntimeLaunches(initialEffects);
  const inputs = initialEffects.filter(row => row.event === 'input' && row.marker !== 'TEST_MODEL_PROBE');
  assert.deepEqual(inputs, []);
  options.custody?.assertLive(); assertOwnedCdpListener(group); await verifyDesktopEmulatedRuntimeFixture(fixture);
  const hosts = groupMembers(group).filter(row => command(row.pid) === `${fixture.node} ${fixture.hostEntry}`);
  assert.equal(hosts.length, 1); const originalHost = hosts[0]!;
  options.custody?.assertLive();
  const discovery = record(await cdp.evaluate('window.electronAPI.agentBackend.getConnections()'));
  assert.equal(discovery.state, 'ready'); const bindings = lifecycleRows(discovery.bindings);
  assert.equal(bindings.length, 2);
  const imported = bindings.find(row => record(row.handle).handleId !== fixture.handleId)!;
  assert.ok(imported); const handleId = String(record(imported.handle).handleId);
  const bundlePins = lifecycleRows(evidence.compiledBundleHashesAfterStartup);
  assert.ok(bundlePins.length > 0 && bundlePins.length <= 4096);
  const proof: EmulatedLifecycleRow = { status: 'INCOMPLETE', sourceKind: seed.sourceKind,
    scope: 'Guarded original app Quit, writer/peer release, different captured Main/Host epoch and saved product readback',
    firstEpoch: { app: evidence.app, host: originalHost, bindings }, beforeQuitProduct: before };
  evidence.finiteImportColdBoundary = proof;
  options.custody?.assertLive(); options.markQuitRequested();
  try { await bounded(cdp.evaluate('window.electronAPI.windowControls.close()'), 3000, 'mixed saved-source cold Quit'); }
  catch { /* Physical exit/release below are authoritative, never an unconfirmed transport acknowledgement. */ }
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && (app.exitCode === null || groupMembers(group).length || (options.custody && groupMembers(options.custody.launcherGroup).length)))
    await new Promise<void>(done => setTimeout(done, 100));
  assert.equal(app.exitCode, 0); assert.equal(app.signalCode, null); assert.deepEqual(groupMembers(group), []);
  assert.equal(processTable().some(row => row.pid === originalHost.pid), false);
  await assert.rejects(lstat(join(fixture.root, 'hoststore/.legacy-agent-host-writer.lock')), { code: 'ENOENT' });
  const cleanup = await observeDesktopEmulatedRuntimeCleanup(fixture); assert.equal(cleanup.absent, true);
  assert.deepEqual(await readFiniteMixedImportedProduct(fixture.root, seed), before);
  assert.deepEqual(await stoppedImportSourceBytes(fixture.root, seed.roots as string[]), seed.before);
  proof.firstCleanup = { appExitCode: app.exitCode, appSignalCode: app.signalCode,
    originalGroupAbsent: true, hostAbsent: true, writerLockReleased: true, peers: cleanup };
  await bounded(cdp.close(), 3000, 'disconnect original mixed-source renderer'); options.adoptRenderer(undefined);
  assert.equal(await portOccupied(), false);
  options.custody?.assertAbsent();
  const next = options.spawnNext(fixture); assert.ok(next.group > 0 && next.group !== group);
  const second: EmulatedLifecycleRow = { status: 'INCOMPLETE', app: { pid: next.app.pid,
    processGroup: next.group, identity: next.identity, invocation: next.invocation } }; proof.secondEpoch = second;
  const connected = await connectCapturedDesktopApp({ app: next.app, group: next.group,
    custody: next.custody, spawnError: next.spawnError, packed: undefined, cdpLibrary, evidence: second });
  options.adoptRenderer(connected.cdp, undefined, next.custody);
  await attachRendererDiagnostics(connected.cdp, String(connected.target.url), second, {
    remainingMs: connected.startupBudgetMs - (performance.now() - connected.startupStarted),
    assertOwnedRenderer: () => { next.custody?.assertLive(); assertOwnedCdpListener(connected.group); } });
  next.custody?.assertLive();
  await verifyCapturedDesktopBinding({ cdp: connected.cdp, group: connected.group, custody: next.custody, mode, fixture,
    evidence: second, repo, packed: undefined, savedTeamBindings: { handleId, original: bindings } });
  const currentHosts = groupMembers(connected.group).filter(row => command(row.pid) === `${fixture.node} ${fixture.hostEntry}`);
  assert.equal(currentHosts.length, 1); assert.notEqual(currentHosts[0]!.pid, originalHost.pid);
  assert.notEqual(currentHosts[0]!.ppid, originalHost.ppid, 'the cold Host belongs to a different original Main');
  options.adoptRenderer(connected.cdp, currentHosts[0]!.pid, next.custody); second.host = currentHosts[0];
  assert.deepEqual(second.compiledBundleHashesAfterStartup, bundlePins);
  assert.deepEqual(await readFiniteMixedImportedProduct(fixture.root, seed), before);
  assert.deepEqual(await stoppedImportSourceBytes(fixture.root, seed.roots as string[]), seed.before);
  const finalEffects = await readDesktopEmulatedRuntimeEffects(fixture);
  assertNoRuntimeLaunches(finalEffects);
  assert.deepEqual(finalEffects.filter(row => row.event === 'input' && row.marker !== 'TEST_MODEL_PROBE'), []);
  second.runtimeAllocations = 0; second.sourceReplays = 0; second.status = 'PASS'; proof.status = 'PASS';
  return connected.cdp;
}
