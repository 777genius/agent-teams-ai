import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileDigest } from './desktop-backend-fixture.ts';
import { readDesktopTaskBoardFixture } from './desktop-claude-native-selection.ts';
import { runtimeDigest } from '../../packages/legacy-agent-host/dist/runtime/identity.js';
import { assertOwnedCdpListener, command, processTable } from './desktop-backend-observations.ts';
import { processFacts } from '../../packages/legacy-agent-host/tests/fixtures/native-input-capture.ts';
import { desktopJsLiteral } from './desktop-ui-controls.ts';
import { desktopActiveMetadata, desktopMetadataProcess, desktopMetadataProfileHash,
  readDesktopMetadataLineage, assertDesktopMetadataLineageRetained,
  readDesktopMetadataEvents, desktopMetadataReadyScopeCount } from './desktop-opencode-metadata-lineage.ts';
import type { DesktopNativeHostSnapshot } from './desktop-opencode-metadata-lineage.ts';
import type { ProcessFact } from '../../packages/legacy-agent-host/tests/fixtures/native-input-capture.ts';
import type { DesktopCdpPort } from './desktop-captured-app.ts';
import type { ConfiguredOpenCodeLaunchPreparation } from '../../packages/legacy-agent-host/tests/fixtures/native-opencode-team/model-probe.ts';
export {
  readNativeProviderArtifact as readDesktopNativeProviderArtifact,
  verifyNativeProviderArtifact as verifyDesktopNativeStopArtifact,
} from '../../packages/legacy-agent-host/tests/fixtures/native-provider-artifact.ts';
const object = (value: unknown): Record<string, unknown> => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
};
const tick = () => new Promise<void>((done) => setTimeout(done, 100));

/** Prepare only an absent original Launch; existing originals retain their exact read/start path. */
export async function readPreparedDesktopInitialLaunch(
  invoke: (operation: string, commandId: string, payload: unknown) => Promise<unknown>,
  readCommandId: string
): Promise<Record<string, unknown>> {
  let read = object(await invoke('team.launch.read', readCommandId, {}));
  assert.equal(read.ok, true, `TEST launch read refused: ${String(read.code)}/${String(read.outcome)}`);
  if (read.value === null) {
    const captured = object(await invoke('team.launch.capture', `${readCommandId}:initial-capture`, { initial: true }));
    assert.equal(captured.ok, true, `TEST initial capture refused: ${String(captured.code)}/${String(captured.outcome)}`);
    const prepared = object(object(captured.value).launch);
    for (const field of ['launchId', 'rosterRevision']) {
      assert.equal(typeof prepared[field], 'string');
      assert.ok(prepared[field]);
    }
    read = object(await invoke('team.launch.read', `${readCommandId}:prepared`, {}));
    assert.equal(read.ok, true, `TEST prepared launch read refused: ${String(read.code)}/${String(read.outcome)}`);
    const selected = object(read.value);
    for (const field of ['launchId', 'rosterRevision'])
      assert.equal(selected[field], prepared[field], `TEST prepared original ${field}`);
  }
  return object(read.value);
}

export async function prepareDesktopNativeStop(options: {
  cdp: Pick<DesktopCdpPort, 'evaluate' | 'send'>;
  fixture: { handleId: string; node: string; hostEntry: string; root?: string };
  group: number;
  evidence: Record<string, unknown>;
  executable: string;
  openCode?: { model: { configuredLaunchPreparation?: ConfiguredOpenCodeLaunchPreparation;
    probes: readonly { requestedModel?: string }[] } | undefined };
  manualPermissions?: boolean;
  returnAt?: 'opening';
}) {
  const { cdp, fixture, group, evidence, executable } = options;
  assert.ok(executable);
  const openCodeModel = options.openCode?.model, preparation = openCodeModel?.configuredLaunchPreparation;
  if (options.openCode) assert.ok(preparation, 'the selected OpenCode setup requires its original preparation port');
  const configuredReadinessMs = Number(process.env.LEGACY_DESKTOP_OPENCODE_SETUP_TIMEOUT_MS ?? '');
  const readinessMs = options.openCode
    ? Number.isFinite(configuredReadinessMs) && configuredReadinessMs > 0
      ? configuredReadinessMs
      : 180_000
    : 45_000;
  const setupDeadline = options.openCode ? Date.now() + readinessMs : undefined;
  const remainingSetupMs = () => {
    if (setupDeadline === undefined) return undefined;
    const remaining = setupDeadline - Date.now();
    assert.ok(remaining > 0, 'Original OpenCode setup observation deadline expired');
    return remaining;
  };
  const invokeSetup = async (operation: string, commandId: string, payload: unknown, useSetupTimeout = false) => {
    assertOwnedCdpListener(group);
    const remaining = remainingSetupMs();
    const response = await cdp!.evaluate(
      `window.electronAPI.agentBackend.invoke(${JSON.stringify({ handle: { handleId: fixture.handleId }, commandId, operation, payload })})`,
      remaining === undefined ? undefined : useSetupTimeout ? remaining : Math.min(30_000, remaining)
    );
    remainingSetupMs();
    return object(response);
  };
  if (options.openCode) assert.ok(fixture.root);
  const globalMetadata = options.openCode
    ? await captureDesktopOpenCodeGlobalMetadata(cdp, { ...fixture, root: fixture.root! }, group,
      () => assertOwnedCdpListener(group), remainingSetupMs) : undefined;
  const selection = await readPreparedDesktopInitialLaunch(invokeSetup, 'TEST-setup-read');
  const groupChats = process.env.LEGACY_DESKTOP_GROUP_CHATS === '1';
  const expectedMembers = groupChats ? 2 : 1;
  assert.ok(Array.isArray(selection.members) && selection.members.length === expectedMembers);
  const memberIds = selection.members.map((value) => {
    const id = object(value).memberId;
    assert.ok(typeof id === 'string' && id.length > 0);
    return id;
  });
  if (groupChats) {
    assert.deepEqual([...memberIds].sort(), ['alice-id', 'bob-id']);
    assert.equal(
      options.returnAt,
      undefined,
      'two-ready-actor proof does not qualify pending-open Quit'
    );
  }
  const memberId = memberIds[0]!;
  const configuration = {
    members: memberIds.map((memberId) => ({
      memberId,
      model: options.openCode ? 'test-local/TEST-model' : 'claude-opus-4-6',
      ...(options.openCode ? {} : { effort: 'medium', fastMode: false, context: 'model-default' }),
      permissions: options.manualPermissions ? 'manual' : 'bypass',
    })),
  };
  if (options.openCode) {
    assert.ok(fixture.root, 'the original Composer has an exact TEST workspace');
    assertOwnedCdpListener(group);
    const response = object(await cdp.evaluate(
      `window.electronAPI.runtimeProviderManagement.loadModels(${desktopJsLiteral({
        runtimeId: 'opencode', providerId: 'test-local', projectPath: join(fixture.root, 'workspace'),
      })})`, remainingSetupMs()
    ));
    remainingSetupMs();
    assert.equal(response.error, undefined, 'actual native catalog is ready before Runtime allocation');
    assert.equal(response.runtimeId, 'opencode');
    const catalog = object(response.models);
    assert.equal(catalog.providerId, 'test-local');
    assert.equal(catalog.catalogState, 'fresh', 'the original Composer project catalog is fresh');
    assert.ok(Array.isArray(catalog.models));
    const model = catalog.models.find(value =>
      object(value).modelId === 'test-local/TEST-model' && object(value).providerId === 'test-local');
    assert.ok(model);
    if (process.env.LEGACY_DESKTOP_CHAT_ATTACHMENTS === '1') {
      const inputs = object(model).declaredInputModalities;
      assert.ok(Array.isArray(inputs) && inputs.includes('image'),
        'the actual native catalog declares image input before the original Composer is used');
    }
  }
  const selectedMetadata = globalMetadata ? await captureDesktopOpenCodeProjectMetadata(
    { ...fixture, root: fixture.root! }, group, globalMetadata,
    { remainingMs: remainingSetupMs, assertOwnedRenderer: () => assertOwnedCdpListener(group) }) : undefined;
  remainingSetupMs();
  const metadata = selectedMetadata?.captured, metadataSources = selectedMetadata?.metadataSources;
  if (metadata) assert.equal(metadata.host.groupId, group, 'metadata belongs to the captured TEST Host');
  let observedMetadata = metadata;
  const observeNative = async () => {
    if (metadata) {
      const { captured: current, runtime } = await observeDesktopOpenCodeMetadata(
        { ...fixture, root: fixture.root! }, group, observedMetadata!);
      observedMetadata = current;
      return { hostPid: current.host.pid, nativeChildren: runtime.map(child => ({
        pid: child.pid, ppid: child.parentPid, pgid: child.groupId,
      })) };
    }
    const table = processTable();
    const hosts = table.filter(row => row.pgid === group &&
      command(row.pid) === `${fixture.node} ${fixture.hostEntry}`);
    assert.equal(hosts.length, 1);
    const hostPid = hosts[0]!.pid;
    return { hostPid, nativeChildren: table.filter(row =>
      row.ppid === hostPid && command(row.pid).startsWith(executable)) };
  };
  const commandId = 'TEST-explicit-sandbox-setup-launch';
  let disarm: (() => void) | undefined;
  if (preparation) {
    const { launchId, rosterRevision } = selection;
    assert.ok(typeof launchId === 'string' && typeof rosterRevision === 'string');
    assert.deepEqual(memberIds, ['alice-id']);
    remainingSetupMs();
    disarm = preparation.arm({ commandId, launchId,
      rosterRevision, memberId, model: configuration.members[0]!.model });
  }
  let start: Record<string, unknown>;
  try {
    start = await invokeSetup('team.launch.start', commandId, {
      launchId: selection.launchId,
      rosterRevision: selection.rosterRevision,
      configuration,
    }, true);
    remainingSetupMs();
    evidence.nativeLaunchResponse = start;
    assert.equal(start.ok, true, `TEST configured launch response: ${JSON.stringify(start)}`);
    if (preparation) {
      assert.ok(openCodeModel);
      assert.equal(preparation.consumed, 1);
      assert.equal(openCodeModel.probes.length, 1);
      assert.equal(openCodeModel.probes[0]!.requestedModel, 'TEST-model');
      evidence.nativeConfiguredPreparation = { commandId, consumed: preparation.consumed,
        probe: openCodeModel.probes[0] };
    }
  } finally { disarm?.(); }
  if (options.returnAt === 'opening') {
    assert.ok(fixture.root, 'exact TEST Runtime store for pending-open observation');
    const deadline = setupDeadline ?? Date.now() + readinessMs;
    do {
      remainingSetupMs();
      const sessions: Record<string, unknown>[] = await readDesktopNativeStopSessions(
        fixture.root
      ).catch((error) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
      });
      remainingSetupMs();
      assert.ok(sessions.length <= 1, 'one exact pending native Runtime');
      const session: Record<string, unknown> | undefined = sessions[0];
      if (session) {
        assert.equal(object(session.binding).runId, selection.launchId);
        assert.equal(object(session.binding).memberId, memberId);
        assert.equal(session.phase, 'opening', 'ready/held is not pending-open Quit acceptance');
        assert.equal(session.nativeReady, false);
        assert.equal(session.sealed, false);
        assert.deepEqual(session.inputs, []);
        const { hostPid, nativeChildren } = await observeNative();
        remainingSetupMs();
        if (nativeChildren.length) {
          assert.equal(nativeChildren.length, 1);
          const nativeExecutableSha256 = await fileDigest(executable);
          remainingSetupMs();
          evidence.nativeSetup = {
            scope: 'Explicit TEST setup returned during actual native open; no input',
            configuration,
            status: 'opening',
            launch: selection,
            session,
            nativeChildren,
            ...(metadata ? { metadataBeforeLaunch: metadata, metadataSources, metadataAtRuntimeObservation: observedMetadata } : {}),
            nativeExecutableSha256,
          };
          return { hostPid, nativeChildren };
        }
      }
      await tick();
      remainingSetupMs();
    } while (Date.now() < deadline);
    throw new Error('No actual pending native open observed; no launch or Quit retry');
  }
  const readyDeadline = setupDeadline ?? Date.now() + readinessMs;
  let ready = object(start.value);
  while (ready.status !== 'ready' && Date.now() < readyDeadline) {
    await tick();
    remainingSetupMs();
    const progress = await invokeSetup('team.launch.read', 'TEST-setup-progress', {});
    remainingSetupMs();
    evidence.nativeLaunchProgressResponse = progress;
    assert.equal(progress.ok, true, `TEST launch progress refused: ${JSON.stringify(progress)}`);
    ready = object(progress.value);
  }
  remainingSetupMs();
  assert.equal(ready.status, 'ready');
  assert.equal(ready.ready, expectedMembers);
  const { hostPid, nativeChildren } = await observeNative();
  remainingSetupMs();
  assert.equal(
    nativeChildren.length,
    expectedMembers,
    'exact captured actual native actors before ordinary Stop'
  );
  const nativeExecutableSha256 = await fileDigest(executable);
  remainingSetupMs();
  evidence.nativeSetup = {
    scope:
      'Explicit selected model/effort setup via actual app IPC; ordinary launch UI is not qualified',
    configuration,
    status: 'ready',
    launch: ready,
    nativeChildren,
    ...(metadata ? { metadataBeforeLaunch: metadata, metadataSources, metadataAtRuntimeObservation: observedMetadata } : {}),
    nativeExecutableSha256,
  };
  return { hostPid, nativeChildren };
}

/** Closed diagnostic projection of one already completed Runtime file read. */
function runtimeReadObservation(sessions: Record<string, unknown>[], runId: string) {
  const source = 'last-successful-runtime-file-read' as const;
  try {
    const row = (value: unknown): Record<string, unknown> | undefined =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown> : undefined;
    const choice = <T extends string>(value: unknown, allowed: readonly T[]): T | 'unavailable' =>
      allowed.find(item => item === value) ?? 'unavailable';
    const bool = (value: unknown) => typeof value === 'boolean' ? value : 'unavailable' as const;
    const matching: Record<string, unknown>[] = [];
    let unknownBindings = 0;
    for (const session of sessions) {
      const observedRun = row(session.binding)?.runId;
      if (typeof observedRun !== 'string' || !observedRun) unknownBindings++;
      else if (observedRun === runId) matching.push(session);
    }
    const selected = matching.length === 1 ? matching[0] : undefined;
    const rawInputs = selected?.inputs;
    const inputs: readonly unknown[] | undefined = Array.isArray(rawInputs) ? rawInputs : undefined;
    return {
      source,
      status: 'observed' as const,
      matchingRecords: matching.length,
      unknownBindings,
      session: selected ? {
        phase: choice(selected.phase, ['unopened', 'opening', 'allocated', 'closing', 'closed', 'held'] as const),
        custody: choice(selected.custody, ['owned', 'released', 'unknown'] as const),
        nativeReady: bool(selected.nativeReady),
        sealed: bool(selected.sealed),
        diagnostic: selected.diagnostic === undefined ? null : choice(selected.diagnostic,
          ['open-unknown', 'open-refused', 'observe-ended', 'observe-failed', 'readiness-unavailable', 'close-unknown'] as const),
        inputCount: inputs?.length ?? null,
        inputs: inputs ? inputs.slice(0, 4).map(value => {
          const input = row(value);
          return {
            phase: choice(input?.phase,
              ['admitted', 'claimed', 'consumed', 'terminal', 'cancelled', 'rejected', 'not-sent', 'unknown'] as const),
            terminal: input && input.terminal === undefined ? null :
              choice(input?.terminal, ['succeeded', 'failed', 'cancelled'] as const),
          };
        }) : 'unavailable' as const,
        inputOverflow: inputs ? inputs.length > 4 : null,
      } : null,
    };
  } catch {
    return { source, status: 'unavailable' as const, matchingRecords: null,
      unknownBindings: null, session: null };
  }
}

/** Read only the actual two-level Runtime store; no Host/RPC/native continuation. */
export async function readDesktopNativeStopSessions(
  root: string,
  observation?: { runId: string; report(value: ReturnType<typeof runtimeReadObservation>): void }
): Promise<Record<string, unknown>[]> {
  const directory = join(root, 'hoststore/runtime-sessions');
  const namespaces = await readdir(directory, { withFileTypes: true });
  assert.ok(
    namespaces.length <= 16 &&
      namespaces.every((entry) => entry.isDirectory() && /^[a-f0-9]{64}$/.test(entry.name))
  );
  const sessions: Record<string, unknown>[] = [];
  for (const namespace of namespaces) {
    const selected = join(directory, namespace.name);
    const entries = await readdir(selected, { withFileTypes: true });
    const files = entries.filter((entry) => /^[a-f0-9]{64}\.json$/.test(entry.name));
    assert.ok(entries.length <= 512 && files.length <= 256);
    const unknown = entries
      .filter((entry) => {
        if (/^[a-f0-9]{64}\.json$/.test(entry.name) || /^\.tmp\.[a-f0-9-]{36}$/.test(entry.name))
          return !entry.isFile();
        // The controller publishes these finite lock sidecars while writing the
        // atomic session record. They are never interpreted as Runtime sessions.
        if (/^member\.lock(?:\.candidate-[1-9]\d*-[a-f0-9-]{36})?$/.test(entry.name))
          return !entry.isFile();
        if (/^member\.lock-transition-v2(?:\.candidate-[1-9]\d*-[a-f0-9-]{36})?$/.test(entry.name))
          return !entry.isDirectory();
        return true;
      })
      .map((entry) => entry.name);
    assert.deepEqual(unknown, [], 'Unexpected Runtime namespace entries');
    for (const file of files)
      sessions.push(object(JSON.parse(await readFile(join(selected, file.name), 'utf8'))));
  }
  if (observation) {
    try {
      observation.report(runtimeReadObservation(sessions, observation.runId));
    } catch {
      // A diagnostic observer cannot change the original read result.
    }
  }
  return sessions;
}

/** Offline board modes may not have created the Runtime store at all. */
export async function readDesktopOfflineRuntimeSessions(root: string): Promise<Record<string, unknown>[]> {
  return readDesktopNativeStopSessions(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' && error.path === join(root, 'hoststore/runtime-sessions'))
      return [];
    throw error;
  });
}

/** Require the entire store to contain only the exact, already-validated unopened Cross-Team rows. */
export function orderDesktopTaskBoardRuntimeCensus(
  sessions: Record<string, unknown>[],
  unopened: Awaited<ReturnType<typeof readDesktopTaskBoardFixture>>['unopenedRuntime'],
  profileId: string
): Record<string, unknown>[] {
  const expected = unopened.filter((row) => row.record !== null);
  assert.equal(sessions.length, expected.length, 'no additional Runtime records on the offline board');
  return expected.map(({ binding, record }) => {
    const matches = sessions.filter((session) => isDeepStrictEqual(session.binding, binding));
    assert.equal(matches.length, 1, 'exact original unopened Cross-Team binding');
    const session = matches[0]!;
    assert.equal(session.profileId, profileId, 'original Runtime profile');
    assert.equal(session.sessionRef, undefined);
    assert.equal(session.control, undefined);
    assert.deepEqual(session.interactions, []);
    assert.ok(Array.isArray(session.inputs));
    const inputs = session.inputs.map(object);
    assert.ok(inputs.every((input) =>
      (input.phase === 'admitted' || input.phase === 'cancelled') && input.terminal === undefined));
    assert.deepEqual({
      phase: session.phase, sealed: session.sealed, config: session.config,
      openFingerprint: session.openFingerprint, custody: session.custody, nativeReady: session.nativeReady,
      admitted: inputs.filter((input) => input.phase === 'admitted').length,
      cancelled: inputs.filter((input) => input.phase === 'cancelled').length,
    }, record, 'physical Runtime row matches the fenced unopened observation');
    return session;
  });
}

export async function readDesktopTaskBoardRuntimeCensus(root: string, evidence: Record<string, unknown>) {
  const fixture = await readDesktopTaskBoardFixture(root, evidence);
  const sessions = orderDesktopTaskBoardRuntimeCensus(
    await readDesktopOfflineRuntimeSessions(root), fixture.unopenedRuntime, fixture.profile.owner.profileId
  );
  return { ...fixture, sessions };
}

/** Read-only observations; original Host custody remains the only process owner. */
export function readDesktopNativeHostProcesses(fixture: { node: string; hostEntry: string }, group: number): DesktopNativeHostSnapshot {
  assert.ok(Number.isSafeInteger(group) && group > 0, 'original captured Desktop group');
  const table = processFacts();
  const hosts = table.filter(row => row.groupId === group && command(row.pid) === `${fixture.node} ${fixture.hostEntry}`);
  assert.equal(hosts.length, 1, 'one exact TEST Host in the original captured Desktop group');
  const host = hosts[0]!;
  return { host, children: table.filter(row => row.parentPid === host.pid) };
}

export function separateDesktopOpenCodeRuntimeChildren(
  original: ReturnType<typeof readDesktopNativeHostProcesses>,
  current: ReturnType<typeof readDesktopNativeHostProcesses>,
  expectedRuntimeCount: 0 | 1 | 3
): ProcessFact[] {
  if (original.metadataLineage || current.metadataLineage) {
    assert.ok(original.metadataLineage && current.metadataLineage);
    assert.deepEqual(current.host, original.host, 'same original Host birth identity');
    assert.deepEqual(current.metadataLineage.profileHashes, original.metadataLineage.profileHashes);
    assertDesktopMetadataLineageRetained(original.metadataLineage, current.metadataLineage);
    const metadata = desktopActiveMetadata(current);
    const runtimes = current.children.filter(row => !metadata.some(child => child.pid === row.pid));
    assert.equal(runtimes.length, expectedRuntimeCount, 'only the expected original Runtime children');
    for (const child of runtimes) assert.equal(child.command, metadata[0]!.command);
    return runtimes;
  }
  assert.equal(original.children.length, 1,
    'the legacy passive path retains exactly one original metadata child');
  assert.deepEqual(current.host, original.host, 'same original Host birth identity');
  assert.equal(new Set(original.children.map(child => child.pid)).size, original.children.length);
  for (const metadata of original.children)
    assert.deepEqual(current.children.find(row => row.pid === metadata.pid), metadata,
      'each original metadata child retains its birth identity without replacement');
  const runtimes = current.children.filter(row => !original.children.some(child => child.pid === row.pid));
  assert.equal(runtimes.length, expectedRuntimeCount, 'only the expected original Runtime children');
  for (const child of runtimes) assert.equal(child.command, original.children[0]!.command, 'same selected Bun executable');
  return runtimes;
}

/** Observe only the existing stderr/file and OS census; never repeat a catalog/native operation. */
async function captureMetadataObservation(fixture: MetadataFixture, group: number,
  profileHashes: readonly string[], original?: DesktopNativeHostSnapshot, expectedRuntimeCount?: 0 | 1 | 3,
  remainingMs?: () => number) {
  const deadline = Date.now() + Math.min(5000, remainingMs?.() ?? 5000); let last: unknown;
  do {
    remainingMs?.();
    let result: { captured: DesktopNativeHostSnapshot; runtime: ProcessFact[] } | undefined;
    try {
      const captured = readDesktopNativeHostProcesses(fixture, group), table = processFacts();
      assert.deepEqual(table.find(row => row.pid === captured.host.pid), captured.host);
      if (original) assert.deepEqual(captured.host, original.host);
      captured.metadataLineage = readDesktopMetadataLineage(fixture.root, captured, profileHashes, table,
        original?.metadataLineage, original?.metadataLineage ? undefined : original?.children);
      const metadata = desktopActiveMetadata(captured);
      const runtime = captured.children.filter(row => !metadata.some(child => child.pid === row.pid));
      const expected = expectedRuntimeCount ?? runtime.length;
      assert.ok(expected === 0 || expected === 1 || expectedRuntimeCount === 3 && expected === 3);
      assert.equal(runtime.length, expected);
      for (const child of runtime) assert.equal(child.command, metadata[0]!.command);
      result = { captured, runtime };
    } catch (error) { last = error; }
    remainingMs?.();
    if (result) {
      if (remainingMs) assert.ok(Date.now() < deadline, 'Original metadata physical observation deadline expired');
      return result;
    }
    await tick();
    remainingMs?.();
  } while (Date.now() < deadline);
  throw last;
}

export function observeDesktopOpenCodeMetadata(fixture: MetadataFixture, group: number,
  original: DesktopNativeHostSnapshot, expectedRuntimeCount?: 0 | 1 | 3) {
  assert.ok(original.metadataLineage);
  return captureMetadataObservation(fixture, group, original.metadataLineage.profileHashes, original, expectedRuntimeCount);
}

type MetadataSource = { sourceId: string; revision: string; profileId: string; configRevision: string;
  scope: 'global' | 'project'; projectPath: string | null };
type MetadataFixture = { root: string; node: string; hostEntry: string };
type GlobalMetadata = { captured: ReturnType<typeof readDesktopNativeHostProcesses>;
  source: MetadataSource; runtimeDigest: string };

type MetadataObservationBudget = {
  remainingMs(): number | undefined;
  assertOwnedRenderer(): void;
  beforePhysical?(): Promise<unknown>;
};
const metadataRemaining = (budget: MetadataObservationBudget): number => {
  budget.assertOwnedRenderer();
  const remaining = budget.remainingMs();
  assert.ok(typeof remaining === 'number' && Number.isFinite(remaining) && remaining > 0,
    'Original metadata observation deadline expired');
  return remaining;
};

function metadataHostCurrent(fixture: MetadataFixture, group: number,
  host: ProcessFact, budget: MetadataObservationBudget): void {
  metadataRemaining(budget);
  assert.deepEqual(readDesktopNativeHostProcesses(fixture, group).host, host, 'same retained metadata Host birth');
  metadataRemaining(budget);
}

async function assertMetadataSelectionCurrent(fixture: MetadataFixture, group: number,
  sources: readonly MetadataSource[], host: ProcessFact, budget: MetadataObservationBudget): Promise<void> {
  metadataHostCurrent(fixture, group, host, budget);
  for (const source of sources) {
    metadataHostCurrent(fixture, group, host, budget);
    const current = await readDesktopOpenCodeMetadataSource(fixture.root, source.projectPath);
    metadataHostCurrent(fixture, group, host, budget);
    assert.deepEqual(current, source, 'same retained metadata source selection');
  }
  metadataRemaining(budget);
}

/** Wait only for the original log's lifecycle transition; the physical oracle below still qualifies it. */
async function captureReadyMetadata(fixture: MetadataFixture, group: number,
  sources: readonly MetadataSource[], host: ProcessFact, budget: MetadataObservationBudget,
  original?: DesktopNativeHostSnapshot) {
  const profileHashes = sources.map(desktopMetadataProfileHash);
  let prefix = original?.metadataLineage?.events.map(event => ({ ...event })) ?? [];
  const assertCurrent = () => assertMetadataSelectionCurrent(fixture, group, sources, host, budget);
  const ready = () => {
    metadataRemaining(budget);
    const events = readDesktopMetadataEvents(fixture.root, host.pid, true);
    assert.deepEqual(events.slice(0, prefix.length), prefix, 'original metadata log prefix is retained while waiting');
    const count = desktopMetadataReadyScopeCount(events, profileHashes, host.pid);
    prefix = events.map(event => ({ ...event }));
    assert.deepEqual(readDesktopNativeHostProcesses(fixture, group).host, host, 'same retained metadata Host birth');
    metadataRemaining(budget);
    return count === profileHashes.length;
  };
  await assertCurrent();
  for (;;) {
    if (ready()) {
      if (!budget.beforePhysical) break;
      await budget.beforePhysical();
      await assertCurrent();
      if (ready()) break;
    }
    await tick();
    await assertCurrent();
  }
  const result = await captureMetadataObservation(fixture, group, profileHashes, original, 0,
    () => metadataRemaining(budget));
  await assertCurrent();
  assert.deepEqual(result.captured.host, host);
  metadataRemaining(budget);
  return result;
}

/** Actual source-derived profile IDs, not the descriptor's common seed profile. */
async function readDesktopOpenCodeMetadataSource(root: string, projectPath: string | null): Promise<MetadataSource> {
  const json = async (path: string) => object(JSON.parse(await readFile(join(root, path), 'utf8')));
  const descriptor = await json('desktop-descriptor.json'), profile = await json('host-profile.json');
  assert.ok(Array.isArray(descriptor.management) && Array.isArray(profile.management));
  const selections = descriptor.management.map(object).filter(row =>
    row.runtimeId === 'opencode' && row.projectPath === projectPath);
  assert.equal(selections.length, 1);
  const selection = selections[0]!, owner = object(profile.owner);
  assert.deepEqual(selection.owner, { ownerId: owner.ownerId, revision: owner.revision });
  const native = profile.management.map(object).filter(row => row.provider === 'opencode' &&
    row.profileId === selection.profileId && row.configRevision === selection.configRevision);
  assert.equal(native.length, 1);
  const index = await json('hoststore/runtime-sources/index.json');
  assert.ok(Array.isArray(index.records) && Array.isArray(index.current));
  const records = index.records.map(object), current = index.current.map(object);
  const matches = records.filter(record => {
    const grant = object(record.grant);
    return current.some(pointer => pointer.sourceId === grant.targetId && pointer.revision === record.revision) &&
      grant.ownerId === owner.ownerId && grant.ownerRevision === owner.revision &&
      grant.contextId === selection.contextId && grant.projectPath === projectPath &&
      grant.runtimeId === 'opencode' && grant.profileId === selection.profileId &&
      grant.configRevision === selection.configRevision;
  });
  assert.equal(matches.length, 1, 'one original current publication for the actual selected scope');
  const selected = matches[0]!, grant = object(selected.grant), candidate = object(selected.candidate);
  assert.deepEqual(candidate.executable, native[0]!.executable);
  const scope = projectPath === null ? 'global' : 'project';
  assert.equal(object(candidate.openCodeConfiguration).scope, scope);
  assert.match(String(grant.targetId), /^[a-f0-9]{64}$/);
  assert.match(String(selected.revision), /^[a-f0-9]{64}$/);
  return { sourceId: String(grant.targetId), revision: String(selected.revision),
    profileId: 'runtime-source:' + selected.revision, configRevision: 'runtime-source:' + selected.revision,
    scope, projectPath };
}

async function metadataOnlyRuntimeDigest(root: string): Promise<string> {
  const sessions = await readDesktopNativeStopSessions(root);
  assert.ok(sessions.every(row => row.phase === 'closed' && row.custody === 'released'),
    'metadata correlation never overlaps a live, opening or uncertain Runtime');
  const directory = join(root, 'hoststore/management-commands');
  const names = (await readdir(directory)).filter(name => /^[a-f0-9]{64}\.json$/.test(name));
  assert.ok(names.length <= 128);
  // A catalog/preflight probe finishes its native close shortly after its read returns (still running
  // at a one-shot read on a loaded runner, run34); wait a bounded moment before asserting.
  const holding = async () => (await Promise.all(names.map(async name =>
    object(JSON.parse(await readFile(join(directory, name), 'utf8'))).resourceHeld === true))).some(Boolean);
  for (let waited = 0; waited < 60_000 && await holding(); waited += 250)
    await new Promise<void>(done => setTimeout(done, 250));
  for (const name of names) {
    const receipt = object(JSON.parse(await readFile(join(directory, name), 'utf8')));
    assert.equal(receipt.resourceHeld, false, 'no probe, verification or credential child remains held');
    if (receipt.kind === 'model.probe')
      assert.ok(['completed', 'cancelled'].includes(String(receipt.phase)),
        'every original no-tool probe has finished its native close');
  }
  return runtimeDigest(sessions);
}

/** After the one original cold metadata read, correlate its real pre-read births without another RPC. */
export async function captureDesktopOpenCodeColdMetadata(fixture: MetadataFixture, group: number,
  before: DesktopNativeHostSnapshot) {
  assert.ok(before.children.length <= 1);
  assert.equal(before.metadataLineage, undefined);
  const source = await readDesktopOpenCodeMetadataSource(fixture.root, null);
  const { captured } = await captureMetadataObservation(fixture, group, [desktopMetadataProfileHash(source)], before, 0);
  assert.equal(captured.children.length, 1);
  return { captured, source };
}

/** Before project selection, observe one actual global catalog child through the existing read-only IPC. */
export async function captureDesktopOpenCodeGlobalMetadata(cdp: Pick<DesktopCdpPort, 'evaluate'>, fixture: MetadataFixture,
  group: number, assertOwnedRenderer: () => void, remainingMs?: () => number | undefined): Promise<GlobalMetadata> {
  assertOwnedRenderer();
  const startedAt = Date.now();
  let raw: unknown;
  try {
    raw = await cdp.evaluate(
      `window.electronAPI.runtimeProviderManagement.loadModels(${desktopJsLiteral({
        runtimeId: 'opencode', providerId: 'test-local', projectPath: null,
      })})`, remainingMs?.() ?? 90_000 /* first cold OpenCode catalog read measured >30s on a loaded runner; only this evaluate */
    );
    console.error(`TEST_COLD_CATALOG_READ_OK elapsedMs=${Date.now() - startedAt}`);
  } catch (error) {
    // Diagnostic only: show how long the cold read ran and whether the Host and its native child were alive.
    let hostState: string;
    try {
      const snapshot = readDesktopNativeHostProcesses(fixture, group);
      hostState = `hostPid=${snapshot.host.pid} childPids=[${snapshot.children.map(row => row.pid).join(',')}]`;
    } catch (probeError) { hostState = `host probe failed: ${probeError instanceof Error ? probeError.message : String(probeError)}`; }
    console.error(`TEST_COLD_CATALOG_READ_FAILED elapsedMs=${Date.now() - startedAt} ${hostState}; see app log Host:MainTiming for the last Main/Host timing line`);
    throw error;
  }
  const response = object(raw);
  assertOwnedRenderer();
  remainingMs?.();
  assert.equal(response.error, undefined); assert.equal(response.runtimeId, 'opencode');
  const catalog = object(response.models);
  assert.equal(catalog.providerId, 'test-local'); assert.equal(catalog.catalogState, 'fresh');
  assert.ok(Array.isArray(catalog.models) &&
    catalog.models.map(object).some(model => model.modelId === 'test-local/TEST-model'));
  const budget = remainingMs ? { remainingMs, assertOwnedRenderer } : undefined;
  const host = budget ? readDesktopNativeHostProcesses(fixture, group).host : undefined;
  if (budget) metadataHostCurrent(fixture, group, host!, budget);
  const source = await readDesktopOpenCodeMetadataSource(fixture.root, null);
  if (budget) metadataHostCurrent(fixture, group, host!, budget);
  remainingMs?.();
  const { captured } = budget
    ? await captureReadyMetadata(fixture, group, [source], host!, budget)
    : await captureMetadataObservation(fixture, group, [desktopMetadataProfileHash(source)], undefined, 0);
  if (budget) metadataHostCurrent(fixture, group, host!, budget);
  remainingMs?.();
  assert.equal(captured.children.length, 1,
    'capture one global owner before project selection; every earlier retired owner remains in the lineage');
  const digest = await metadataOnlyRuntimeDigest(fixture.root);
  if (budget) {
    await assertMetadataSelectionCurrent(fixture, group, [source], host!, budget);
    assertOwnedRenderer();
  }
  remainingMs?.();
  return { captured, source, runtimeDigest: digest };
}

/** Preserve the full original lineage and correlate both captured scopes with their actual native owners. */
export async function captureDesktopOpenCodeProjectMetadata(fixture: MetadataFixture, group: number,
  global: GlobalMetadata, budget?: MetadataObservationBudget) {
  const assertCurrent = () => { if (budget) metadataHostCurrent(fixture, group, global.captured.host, budget); };
  assertCurrent();
  const source = await readDesktopOpenCodeMetadataSource(fixture.root, null);
  assertCurrent();
  const sources = [source, await readDesktopOpenCodeMetadataSource(fixture.root, join(fixture.root, 'workspace'))];
  assertCurrent();
  assert.deepEqual(sources[0], global.source, 'global selection did not change while project metadata loaded');
  assert.equal(await metadataOnlyRuntimeDigest(fixture.root), global.runtimeDigest,
    'catalog/preflight did not create or alter a Runtime');
  assertCurrent();
  const { captured } = budget
    ? await captureReadyMetadata(fixture, group, sources, global.captured.host, budget, global.captured)
    : await captureMetadataObservation(fixture, group, sources.map(desktopMetadataProfileHash), global.captured, 0);
  assert.equal(captured.children.length, 2, 'one observed native owner for each exact captured scope');
  const metadataSources = sources.map(source => ({
    ...source, process: desktopMetadataProcess(captured, desktopMetadataProfileHash(source)),
  }));
  assertDesktopOpenCodeMetadataSources(metadataSources, captured);
  if (budget) metadataRemaining(budget);
  return { captured, metadataSources };
}

/** Retained source/profile and birth pairs are immutable evidence, never signal authority. */
export function assertDesktopOpenCodeMetadataSources(value: unknown, captured: unknown): void {
  assert.ok(Array.isArray(value) && value.length === 2);
  const rows = value.map(object);
  assert.deepEqual(rows.map(row => row.scope), ['global', 'project']);
  assert.equal(rows[0]!.projectPath, null);
  assert.ok(typeof rows[1]!.projectPath === 'string' && rows[1]!.projectPath.length > 0);
  for (const row of rows) {
    assert.match(String(row.sourceId), /^[a-f0-9]{64}$/);
    assert.match(String(row.revision), /^[a-f0-9]{64}$/);
    assert.equal(row.profileId, 'runtime-source:' + row.revision);
    assert.equal(row.configRevision, row.profileId);
    const child = object(row.process);
    assert.ok(Number.isSafeInteger(child.pid) && Number(child.pid) > 1);
    assert.ok(typeof child.birth === 'string' && child.birth.length > 0);
  }
  const physical = object(captured);
  assert.ok(Array.isArray(physical.children));
  const native = captured as DesktopNativeHostSnapshot;
  assert.ok(native.metadataLineage, 'source correlation includes exact original owner observations');
  assert.deepEqual(native.metadataLineage.profileHashes, rows.map(row => desktopMetadataProfileHash({
    profileId: String(row.profileId), configRevision: String(row.configRevision),
  })));
  for (const row of rows) assert.deepEqual(row.process, desktopMetadataProcess(native,
    desktopMetadataProfileHash({ profileId: String(row.profileId), configRevision: String(row.configRevision) })));
  assert.deepEqual(rows.map(row => row.process).sort((a, b) => Number(object(a).pid) - Number(object(b).pid)),
    [...physical.children].sort((a, b) => Number(object(a).pid) - Number(object(b).pid)),
    'source owner witnesses retain exactly the captured physical children');
  assert.notEqual(rows[0]!.sourceId, rows[1]!.sourceId);
  assert.notEqual(rows[0]!.profileId, rows[1]!.profileId);
  assert.notEqual(object(rows[0]!.process).pid, object(rows[1]!.process).pid);
  assert.equal(object(rows[0]!.process).parentPid, object(rows[1]!.process).parentPid);
}

/** Capture before failure cleanup, so a later Quit cannot be mistaken for UI Stop. */
export function captureDesktopNativeStopPresence(setup: unknown) {
  const children = object(setup).nativeChildren;
  assert.ok(Array.isArray(children));
  const captured = children.map((child) => Number(object(child).pid));
  assert.ok(captured.every((pid) => Number.isSafeInteger(pid) && pid > 1));
  const current = processTable();
  return {
    phase: 'before guarded failure Quit',
    capturedPids: captured,
    presentPids: captured.filter((pid) => current.some((row) => row.pid === pid)),
  };
}

/** Capture the already loaded global and project owners without issuing another catalog read. */
export async function captureDesktopOpenCodeLaunchMetadata(fixture: MetadataFixture, group: number,
  projectPath: string, budget: MetadataObservationBudget) {
  const { host } = readDesktopNativeHostProcesses(fixture, group);
  const sources = await Promise.all([null, projectPath].map(path => readDesktopOpenCodeMetadataSource(fixture.root, path)));
  const { captured } = await captureReadyMetadata(fixture, group, sources, host, budget);
  const metadataSources = sources.map(source => ({
    ...source, process: desktopMetadataProcess(captured, desktopMetadataProfileHash(source)),
  }));
  assertDesktopOpenCodeMetadataSources(metadataSources, captured);
  return { captured, metadataSources };
}
