// Original packaged UI -> captured Host -> official SDK -> localhost model.
// Tool-window enumeration, model reasoning and forced-exit are separate gates.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pause, type PackagedDefaultCdp } from './packaged-default-cdp.ts';
import { type DefaultProcessLedger, type ProcessIdentity } from './packaged-default-processes.ts';
import { configuredDefault, probePrompt, type GatewayRequest } from './default-model-gateway.ts';
import type { Fingerprint } from './packaged-default-artifact.ts';
import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections.ts';
import type { BackendRosterConfiguration } from '../../../src/features/agent-backend/contracts/roster.ts';
import type { BackendTeamSnapshot } from '../../../src/features/agent-backend/contracts/teamSnapshot.ts';
import type { BackendLaunchSnapshot, BackendLaunchModelConfigurationView } from '../../../src/features/agent-backend/contracts/launch.ts';
import type { BackendRuntimeSnapshot, BackendActivitySnapshot } from '../../../src/features/agent-backend/contracts/operations.ts';
// @ts-expect-error Existing native process inventory is a JavaScript utility.
import { powershell } from '../opencode-diagnostics/platform.mjs';

interface ProductInput {
  cdp: PackagedDefaultCdp;
  ledger: DefaultProcessLedger;
  appIdentity: ProcessIdentity;
  nativeExecutable: Fingerprint;
  gatewayRequests: GatewayRequest[];
  project: string;
  evidenceRoot: string;
  marker: string;
}
export interface PackagedHostTeam {
  readonly name: string;
  readonly key: string;
  readonly handle: { readonly handleId: string };
}
type ReadOperation = 'team.snapshot' | 'team.roster.read' | 'team.launch.read' |
  'team.launch.model.configuration.read' | 'runtime.read' | 'runtime.activity.snapshot';
type ReadCdp = Pick<PackagedDefaultCdp, 'evaluate'>;

async function until<T>(label: string, read: () => Promise<T | null | false | undefined>,
  timeout = 180_000): Promise<T> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await read();
    assert(Date.now() < deadline, 'Product Windows observation exceeded deadline: ' + label);
    if (result) return result;
    await pause(300);
  }
  throw new Error('Product Windows E2E timeout: ' + label);
}
function alive(original: ProcessIdentity): boolean {
  assert(Number.isSafeInteger(original.pid) && original.pid > 0 &&
    typeof original.birth === 'string' && Number.isFinite(Date.parse(original.birth)),
  'Original worker identity unavailable');
  // The shared census omits unreadable CreationDate rows. Query this captured
  // PID directly so an unknown birth cannot be mistaken for retirement.
  const rows: unknown = JSON.parse(powershell(
    '$rows=@(Get-CimInstance Win32_Process -Filter "ProcessId = ' + original.pid +
    '" -ErrorAction Stop | ForEach-Object { [pscustomobject]@{ pid=[int]$_.ProcessId; ' +
    'birth=$(if ($null -eq $_.CreationDate) {$null} else {$_.CreationDate.ToUniversalTime().ToString("o")}) } }); ' +
    'ConvertTo-Json -InputObject $rows -Compress'
  ).replace(/^\uFEFF/, '').trim());
  assert(Array.isArray(rows) && rows.length <= 1, 'Invalid original worker census');
  if (rows.length === 0) return false;
  const current = rows[0] as { pid?: unknown; birth?: unknown } | null;
  assert(current && current.pid === original.pid && typeof current.birth === 'string' &&
    Number.isFinite(Date.parse(current.birth)), 'Original worker birth unavailable');
  return current.birth === original.birth;
}
async function connections(cdp: ReadCdp) {
  const value = await cdp.evaluate<BackendConnectionSnapshot>('window.electronAPI.agentBackend.getConnections()');
  assert.equal(value.state, 'ready');
  assert.equal(value.unavailableOwners?.length ?? 0, 0);
  return value.bindings;
}
async function assertOriginal(cdp: ReadCdp, team: PackagedHostTeam) {
  const matching = (await connections(cdp)).filter((row) => row.handle.handleId === team.handle.handleId);
  assert.equal(matching.length, 1, 'One original captured Host handle required');
  assert.equal(matching[0]!.label, team.name, 'Original Host Team changed');
  assert.equal(matching[0]!.projectContextMode, 'shared');
}

/** Public read-only operations; application actions never use this port. */
export async function readPackagedHostValue<T>(cdp: ReadCdp, team: PackagedHostTeam,
  operation: ReadOperation, payload: Record<string, unknown> = {}): Promise<T> {
  const value = await readPackagedHostNullable<T>(cdp, team, operation, payload);
  assert(value !== null, 'Original Host read returned no value: ' + operation);
  return value;
}

/** `team.launch.read` is null until the Host has a current launch for this Team. */
async function readPackagedHostNullable<T>(cdp: ReadCdp, team: PackagedHostTeam,
  operation: ReadOperation, payload: Record<string, unknown> = {}): Promise<T | null> {
  assert(['team.snapshot', 'team.roster.read', 'team.launch.read',
    'team.launch.model.configuration.read', 'runtime.read', 'runtime.activity.snapshot'].includes(operation));
  await assertOriginal(cdp, team);
  const response = await cdp.evaluate<{ ok: boolean; value?: T }>(
    'window.electronAPI.agentBackend.invoke(' + JSON.stringify({
      handle: team.handle, commandId: randomUUID(), operation, payload,
    }) + ')');
  assert.equal(response.ok, true, 'Original Host read refused: ' + operation);
  await assertOriginal(cdp, team);
  if (response.value === null) return null;
  assert(response.value && typeof response.value === 'object');
  return response.value;
}

export async function capturePackagedHostTeam(cdp: PackagedDefaultCdp, name: string, project: string) {
  const matches = (await connections(cdp)).filter((row) => row.label === name && !row.projectContext);
  assert.equal(matches.length, 1, 'One ordinary UI-created shared Host Team required');
  const handleId = matches[0]!.handle.handleId;
  assert(typeof handleId === 'string' && handleId.length > 0 && handleId.length <= 256 && !handleId.includes('\0'));
  const team: PackagedHostTeam = Object.freeze({ name, key: 'host-team:' + encodeURIComponent(handleId),
    handle: Object.freeze({ handleId }) });
  const roster = await readPackagedHostValue<BackendRosterConfiguration>(cdp, team, 'team.roster.read');
  const snapshot = await readPackagedHostValue<BackendTeamSnapshot>(cdp, team, 'team.snapshot');
  assert.equal(snapshot.teamName, name);
  assert.equal(snapshot.nextCursor ?? null, null, 'This finite new Team must be fully observed');
  assert.equal(roster.savedSettings?.providerId, 'anthropic');
  assert.equal(roster.savedSettings?.model, configuredDefault, 'Saved Default must be concrete, not the catalog recommendation');
  assert.equal(await realpath(roster.savedSettings!.cwd!), await realpath(project));
  assert.equal(roster.savedSettings?.projectContextMode, 'shared');
  return { team, roster, snapshot };
}

export async function chooseSharedPackagedCreate(cdp: PackagedDefaultCdp) {
  const scope = 'document.querySelector("[data-testid=create-team-page]")';
  const optional = `[...${scope}.querySelectorAll('button[aria-controls]')].find(e=>e.textContent.includes('Optional launch settings'))`;
  if (await cdp.evaluate(`(${optional})?.getAttribute('aria-expanded')==='false'`))
    await cdp.clickElement(optional);
  await cdp.click('#team-project-context-mode');
  await cdp.clickElement(`[...document.querySelectorAll('[role="option"]')].find(e=>e.textContent.trim()==='Shared across projects')`);
  await cdp.wait(`document.querySelector('#team-project-context-mode')?.textContent.includes('Shared across projects')`, 'original shared project choice');
}

async function selected(cdp: PackagedDefaultCdp, team: PackagedHostTeam) {
  await assertOriginal(cdp, team);
  assert(await cdp.evaluate(`Boolean(document.querySelector('div[data-team-name='+CSS.escape(${JSON.stringify(team.key)})+']'))`),
    'Original captured Team must be open in the real UI');
}
export async function selectPackagedHostTeam(cdp: PackagedDefaultCdp, team: PackagedHostTeam) {
  await assertOriginal(cdp, team);
  await cdp.click('[aria-label="More actions"]'); await cdp.clickText('Teams');
  await cdp.click(`[role="button"][data-team-name=${JSON.stringify(team.key)}]`);
  await cdp.wait(`Boolean(document.querySelector('div[data-team-name='+CSS.escape(${JSON.stringify(team.key)})+']'))`, 'exact original Host Team detail');
  await selected(cdp, team);
}
export async function launchSavedPackagedHostTeam(cdp: PackagedDefaultCdp, team: PackagedHostTeam) {
  await selectPackagedHostTeam(cdp, team); await cdp.clickText('Launch');
  await cdp.wait('Boolean(document.querySelector(\'[role="dialog"]\'))', 'original Launch dialog');
  await cdp.clickText('Launch team', 'document.querySelector(\'[role="dialog"]\')');
  await cdp.wait('!document.querySelector(\'[role="dialog"]\')', 'original Launch completed', 180_000);
  return until('original Host launch readiness', async () => {
    const launch = await readPackagedHostNullable<BackendLaunchSnapshot>(cdp, team, 'team.launch.read');
    return launch !== null && launch.status === 'ready' && launch.ready === launch.expected &&
      launch.members.every((member) => member.nativeReady && member.usable && member.generation) ? launch : null;
  });
}

export async function observePackagedSdkActors(ledger: DefaultProcessLedger, executable: Fingerprint, count: number) {
  return until('exact original packaged SDK actors', async () => {
    const rows = ledger.sample().filter((row) => typeof row.executable === 'string' &&
      path.win32.normalize(row.executable).toLowerCase() === path.win32.normalize(executable.path).toLowerCase());
    if (rows.length !== count) return null;
    assert(rows.every(alive));
    return rows.map((row) => Object.freeze({ ...row }));
  }, 30_000);
}

export async function sendPackagedHostMessage(cdp: PackagedDefaultCdp, team: PackagedHostTeam,
  member: { memberId: string; name: string; generation: string }, text: string,
  requests: GatewayRequest[], marker?: string) {
  await selected(cdp, team);
  const payload = { memberId: member.memberId, expectedGeneration: member.generation };
  const before = await readPackagedHostValue<BackendRuntimeSnapshot>(cdp, team, 'runtime.read', payload);
  assert.equal(before.generation, member.generation); assert.equal(before.custody, 'owned');
  assert.equal(before.nativeReady, true);
  const previous = new Set(before.inputs.map((input) => input.inputId));
  const label = member.name === 'team-lead' ? 'lead' : member.name;
  await cdp.click(`button[aria-label^=${JSON.stringify(label + ',')}]`);
  await cdp.clickElement(`[...document.querySelectorAll('.message-composer-action-modes button[role="radio"]')].find(e=>e.textContent.trim()==='Do')`);
  assert.equal(await cdp.evaluate("document.querySelector('.message-composer-flat-layout textarea')?.id"),
    'compose-' + team.key, 'Physical Composer must belong to the captured Host Team');
  await cdp.fill('.message-composer-flat-layout textarea', text); await selected(cdp, team);
  assert.equal(await cdp.evaluate('document.hasFocus()'), true);
  const floor = requests.length;
  await cdp.click('button.message-composer-send-button');
  await cdp.wait("document.querySelector('.message-composer-flat-layout textarea')?.value===''", 'original Composer accepted input', 60_000);
  const receipt = await until('addressed original SDK request and terminal PONG', async () => {
    const runtime = await readPackagedHostValue<BackendRuntimeSnapshot>(cdp, team, 'runtime.read', payload);
    assert.equal(runtime.generation, member.generation);
    const added = runtime.inputs.filter((input) => !previous.has(input.inputId));
    assert(added.length <= 1, 'One original Composer send must create at most one input');
    if (added.length !== 1 || added[0]!.terminal !== 'succeeded') return null;
    const activity = await readPackagedHostValue<BackendActivitySnapshot>(cdp, team, 'runtime.activity.snapshot', payload);
    const reply = activity.latest.text.find((event) => event.inputId === added[0]!.inputId &&
      event.data && typeof event.data === 'object' && !Array.isArray(event.data) &&
      event.data.kind === 'text' && event.data.phase === 'complete' &&
      typeof event.data.text === 'string' && event.data.text.trim() === 'PONG');
    const request = requests.slice(floor).find((entry) => entry.path === '/v1/messages' &&
      entry.model === configuredDefault && entry.authorized && entry.allowed && entry.completed && (!marker || entry.productMarkerSeen));
    return reply && request ? { inputId: added[0]!.inputId, eventId: reply.eventId, requestId: request.id } : null;
  }, 120_000);
  assert.equal(await cdp.evaluate('document.hasFocus()'), true);
  return receipt;
}

export async function stopPackagedHostTeam(cdp: PackagedDefaultCdp, team: PackagedHostTeam,
  launch: BackendLaunchSnapshot, actors: readonly ProcessIdentity[]) {
  await selected(cdp, team);
  assert(actors.length > 0 && actors.every(alive), 'Original SDK actors must be alive before actual UI Stop');
  await cdp.click('button[aria-label="Stop"]');
  await until('original native actor retirement after UI Stop', async () => {
    for (const member of launch.members) {
      const runtime = await readPackagedHostValue<BackendRuntimeSnapshot>(cdp, team, 'runtime.read', {
        memberId: member.memberId, expectedGeneration: member.generation,
      });
      assert.equal(runtime.generation, member.generation);
      if (runtime.custody !== 'released' || runtime.phase !== 'closed') return null;
    }
    return actors.every((actor) => !alive(actor)) ? true : null;
  }, 45_000);
}

export async function proveWindowsProductTeam(input: ProductInput) {
  assert.equal(process.platform, 'win32');
  const { cdp, ledger, appIdentity, nativeExecutable, gatewayRequests, project, evidenceRoot, marker } = input;
  assert(/^WINDOWS_PRODUCT_TEAM_E2E_[0-9a-f-]{36}$/.test(marker));
  const name = 'windows-product-e2e-' + marker.slice(-12);
  const report: Record<string, unknown> = {
    schemaVersion: 2, kind: 'actual-packaged-Host-UI-native-Team', platform: 'win32',
    appPid: appIdentity.pid, teamName: name, passed: false,
    modelEndpoint: 'localhost-only', paidModelInvoked: false,
    fullSemanticInferenceProven: false, realToolCallsProven: false,
    actualConsoleWindowsEnumerated: false, forceExitRetirementProven: false,
  };
  let team: PackagedHostTeam | undefined;
  let stopped = false;
  try {
    await cdp.click('[aria-label="More actions"]'); await cdp.clickText('Teams');
    await cdp.clickText('Create Team');
    const create = 'document.querySelector("[data-testid=create-team-page]")';
    await cdp.clickText('Custom path', create);
    await cdp.fill('[data-testid=create-team-page] input[aria-label="Custom working directory"]', project);
    await cdp.fill('#team-name', name);
    if (await cdp.evaluate('document.querySelector("#solo-team")?.getAttribute("aria-checked")==="true"'))
      await cdp.click('#solo-team');
    await chooseSharedPackagedCreate(cdp);
    await cdp.fill('#team-prompt', 'Owned sandbox only. Do not modify files or invoke tools. Reply READY.');
    if (!await cdp.evaluate('document.querySelector("#create-skip-permissions")?.getAttribute("aria-checked")==="true"'))
      await cdp.click('#create-skip-permissions');
    await cdp.click('[data-testid=create-team-page] button[aria-label="Edit as JSON"]');
    await cdp.click('[data-testid=create-team-page] .cm-editor .cm-content .cm-line:first-child');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, commands: ['selectAll'] });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2 });
    await cdp.send('Input.insertText', { text: JSON.stringify([{ name: 'worker', role: 'Native Windows process acceptance',
      providerId: 'anthropic', model: configuredDefault }]) });
    await cdp.wait('document.querySelector(\'[data-role="member-row"] input[aria-label="Member 1 name"]\')?.value==="worker"', 'original worker definition');
    if (!await cdp.evaluate('document.querySelector("#launch-team")?.getAttribute("aria-checked")==="true"'))
      await cdp.click('#launch-team');
    // A late form update cancels a queued Create with an explicit "Click again" notice;
    // a user clicks once more, so does this test (bounded).
    const draftChanged = `(${create})?.textContent?.includes('You changed the form, so we stopped waiting')`;
    for (let attempt = 1; ; attempt++) {
      await cdp.clickText('Create', create);
      const outcome = await cdp.wait<string>(`!${create} ? 'created' : ${draftChanged} ? 'changed' : ''`,
        'actual original Create and Launch', 180_000);
      if (outcome === 'created') break;
      assert(attempt < 3, 'Create was cancelled by repeated form changes');
      await pause(1_000);
    }
    const captured = await capturePackagedHostTeam(cdp, name, project); team = captured.team;
    const launch = await until('original two-member native readiness', async () => {
      const value = await readPackagedHostNullable<BackendLaunchSnapshot>(cdp, team!, 'team.launch.read');
      return value !== null && value.expected === 2 && value.status === 'ready' && value.ready === 2 &&
        value.members.every((member) => member.nativeReady && member.usable && member.generation) ? value : null;
    });
    const settings = await readPackagedHostValue<BackendLaunchModelConfigurationView>(cdp, team, 'team.launch.model.configuration.read');
    assert(settings.members.every((member) => member.selected?.provider === 'claude' && member.selected.model === configuredDefault));
    const worker = captured.roster.members.find((member) => member.name === 'worker'); assert(worker);
    const live = launch.members.find((member) => member.memberId === worker.memberId); assert(live?.generation);
    const actors = await observePackagedSdkActors(ledger, nativeExecutable, 2);
    report.original = { handle: team.handle, launch, actors };
    report.message = await sendPackagedHostMessage(cdp, team,
      { memberId: worker.memberId, name: worker.name, generation: live.generation },
      probePrompt + ' ' + marker, gatewayRequests, marker);
    await cdp.screenshot(path.join(evidenceRoot, 'windows-product-team.png'));
    await stopPackagedHostTeam(cdp, team, launch, actors); stopped = true;
    report.originalActorsRetiredAfterUiStop = true;
    report.focusedAtMessageBoundaries = true;
    report.passed = true;
    return report;
  } finally {
    if (team && !stopped) {
      await selected(cdp, team).then(() => cdp.click('button[aria-label="Stop"]')).catch(() => undefined);
    }
    await writeFile(path.join(evidenceRoot, 'windows-product-team-result.json'), JSON.stringify(report, null, 2) + '\n');
  }
}
