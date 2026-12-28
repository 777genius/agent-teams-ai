import assert from 'node:assert/strict';

import { parseHostTeamSelectionKey } from '../../src/features/agent-backend/contracts/teamSelection.ts';
import { parseHostTeamRunId } from '../../src/features/agent-backend/contracts/teamRunSelection.ts';
import {
  PROVIDER_LAUNCH_AUTHORITY_MARKER_ATTRIBUTE,
  PROVIDER_LAUNCH_AUTHORITY_MARKER_LIMIT,
  readProviderLaunchAuthorityMarker,
} from '../../src/shared/utils/providerLaunchAuthorityMarker.ts';
import { openOriginalCreateForm } from '../legacy-agent-host/desktop-create-config-ui-smoke.ts';
import { createDesktopUiControls, desktopJsLiteral } from '../legacy-agent-host/desktop-ui-controls.ts';
import type { UiCdpPort } from '../legacy-agent-host/desktop-ui-controls.ts';

type Row = Record<string, unknown>;
export interface WindowsHostTeam {
  readonly key: string;
  readonly name: string;
  readonly runId: string;
  readonly launchId: string;
}
export interface WindowsHostTeamRead {
  readonly data: Row;
  readonly runtime: Row;
  readonly alive: boolean;
  readonly aliveTeams: string[];
}
const row = (value: unknown): Row => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Row;
};

/** Only the selected provider's visible model grid can delay this model choice. */
export function windowsModelStabilityExpression(choice: string, provider?: string, pickerGrid?: string): string {
  return `(() => {
    const visible = e => { const r=e.getBoundingClientRect(); return r.width>0&&r.height>0; };
    const targets = [...document.querySelectorAll(${desktopJsLiteral(choice)})].filter(visible);
    ${provider && pickerGrid ? `const providers=[...document.querySelectorAll(${desktopJsLiteral(provider)})].filter(visible);
    const grids=[...document.querySelectorAll(${desktopJsLiteral(pickerGrid)})].filter(visible);
    if(providers.length!==1||providers[0].getAttribute('data-state')!=='active'||grids.length!==1) { window.__sonnetListStable=undefined; return false; }` : ''}
    const grid = targets.length === 1 ? targets[0].closest('[data-testid="team-model-selector-model-grid"]') : null;
    const cards = grid ? [...grid.querySelectorAll('[data-testid="team-model-selector-model-option"]')] : [];
    const busySelector = '[aria-busy="true"],[data-loading],[role="progressbar"],.animate-spin';
    const busy = grid && (grid.matches(busySelector) || grid.querySelector(busySelector));
    const signature = cards.map((card) => {
      const r = card.getBoundingClientRect();
      return [card.getAttribute('data-model-id'), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(':');
    }).join('|');
    const previous = window.__sonnetListStable;
    const now = Date.now();
    if (busy || !signature) { window.__sonnetListStable = undefined; return false; }
    if (!previous || previous.signature !== signature) { window.__sonnetListStable = { signature, since: now }; return false; }
    return now - previous.since >= 300;
  })()`;
}

/** Retry transient snapshot observations within the caller's existing read deadline. */
export function isRetryableWindowsHostRead(error: unknown): boolean {
  const message = String(error).split('\n', 1)[0];
  return /^(?:Error: )*(?:HostTeamOperationError: (?:Host team operation runtime-unavailable|Host runtime state unavailable) \(not-dispatched\)|Stale Host product snapshot|Stale Host launch read)$/u.test(message);
}

export function readWindowsHostMemberGeneration(value: unknown): string {
  const member = row(value), generation = member.runtimeGeneration;
  assert.equal(member.alive, true, 'Original addressed Host member must be alive');
  assert.ok(typeof generation === 'string' && generation.length > 0 && generation.length <= 256 &&
    !generation.includes('\0'), 'Original Host generation must remain an opaque string');
  return generation;
}

/** Restart replaces one native generation while retaining the same ordinary Team/run. */
export function readWindowsHostRestartGeneration(before: Row, after: Row, member: string): string {
  assert.equal(after.teamName, before.teamName, 'Restart changed the original Host Team');
  assert.equal(after.runId, before.runId, 'Restart changed the original Host run or roster');
  const original = row(row(before.members)[member]), current = row(row(after.members)[member]);
  const generation = readWindowsHostMemberGeneration(current);
  assert.notEqual(generation, readWindowsHostMemberGeneration(original), 'Restart retained the old generation');
  assert.equal(current.providerId, original.providerId, 'Restart changed the original provider');
  assert.equal(current.runtimeModel, original.runtimeModel, 'Restart changed the original model');
  assert.equal(current.cwd, original.cwd, 'Restart changed the original project');
  return generation;
}

/** Public canonical reads only. All writes in this fixture use the visible original controls. */
export async function readWindowsHostTeam(
  cdp: Pick<UiCdpPort, 'evaluate'>,
  selection: Pick<WindowsHostTeam, 'key' | 'name'>
): Promise<WindowsHostTeamRead> {
  parseHostTeamSelectionKey(selection.key);
  const value = row(await cdp.evaluate(`(async()=>{
    const {api}=await import('/api/index.ts');
    const key=${desktopJsLiteral(selection.key)};
    const reads=[
      api.teams.getData(key),api.teams.getTeamAgentRuntime(key),api.teams.processAlive(key),api.teams.aliveList()
    ];
    try {
      const [data,runtime,alive,aliveTeams]=await Promise.all(reads);
      return {data,runtime,alive,aliveTeams};
    } catch (error) {
      // Drain already-dispatched reads before allowing the next poll.
      await Promise.allSettled(reads);
      throw error;
    }
  })()`));
  const data = row(value.data), runtime = row(value.runtime);
  assert.equal(row(data.config).name, selection.name, 'Read must retain the exact UI-created Team');
  assert.equal(runtime.teamName, selection.key, 'Runtime read must retain the Host handle');
  assert.equal(typeof value.alive, 'boolean');
  assert.ok(Array.isArray(value.aliveTeams) && value.aliveTeams.every(key => typeof key === 'string'));
  return { data, runtime, alive: value.alive as boolean, aliveTeams: value.aliveTeams as string[] };
}

/** One passive failure observation. It can never authorize an action or replace its error. */
export async function retainWindowsCreateFailure(
  cdp: Pick<UiCdpPort, 'evaluate'>,
  options: { assertOwnedRenderer(): void; step(value: Row): void },
  failure: unknown,
  action: 'create-action-unavailable' | 'create-completion-unavailable' = 'create-action-unavailable',
): Promise<never> {
  let facts: Row = { status: 'unavailable' };
  try {
    options.assertOwnedRenderer();
    const value = row(await cdp.evaluate(`(() => {
      const pages=document.querySelectorAll('[data-testid="create-team-page"]');
      if(pages.length>256)throw Error('TEST page observation exceeds its bound');
      if(pages.length!==1)return {pageCount:pages.length};
      const page=pages[0],buttons=[...page.querySelectorAll('button')];
      if(buttons.length>256)throw Error('TEST button observation exceeds its bound');
      const labels={create:'Create',skipPreflight:'Skip preflight and create',queued:'Checking the setup, then creating...',creating:'Creating...',finishSetup:'Finish team setup'};
      const actions=Object.fromEntries(Object.entries(labels).map(([key,label])=>{
        const matches=buttons.filter(button=>button.textContent?.trim()===label);
        return [key,{count:matches.length,visible:matches.filter(button=>{const r=button.getBoundingClientRect();return r.width>0&&r.height>0;}).length,
          disabled:matches.filter(button=>button.disabled||button.getAttribute('aria-disabled')==='true').length}];
      }));
      const notices=page.querySelectorAll('#create-team-launch-authority-blocker');
      let authorityRole='unknown',authorityMarker;
      if(notices.length===1){
        try {
          const role=notices[0].getAttribute('role');
          if(role==='status'||role==='alert')authorityRole=role;
        } catch {}
        try {
          const marker=notices[0].getAttribute(${desktopJsLiteral(PROVIDER_LAUNCH_AUTHORITY_MARKER_ATTRIBUTE)});
          if(typeof marker==='string'&&marker.length<=${PROVIDER_LAUNCH_AUTHORITY_MARKER_LIMIT})authorityMarker=marker;
        } catch {}
      }
      const gate=page.querySelectorAll('button[data-submit-state]');
      const submit=gate.length===1?{state:gate[0].getAttribute('data-submit-state'),prepare:gate[0].getAttribute('data-prepare-state'),gates:gate[0].getAttribute('data-submit-gates')}:undefined;
      const launch=page.querySelector('#launch-team')?.getAttribute('data-state');
      return {pageCount:1,buttonCount:buttons.length,actions,launch:launch===undefined?'missing':launch==='checked'||launch==='unchecked'?launch:'other',
        alerts:page.querySelectorAll('[role="alert"]').length,invalid:page.querySelectorAll('[aria-invalid="true"]').length,
        authorityNotices:notices.length,authorityRole,authorityMarker,submit,
        spinners:page.querySelectorAll('svg.animate-spin,svg[class~="motion-safe:animate-spin"]').length};
    })()`));
    options.assertOwnedRenderer();
    const count = (input: unknown): number => {
      assert(typeof input === 'number' && Number.isSafeInteger(input) && input >= 0 && input <= 256);
      return input;
    };
    const pageCount = count(value.pageCount);
    if (pageCount !== 1) facts = { status: 'observed', pageCount };
    else {
      const source = row(value.actions), actions: Row = {}, buttonCount = count(value.buttonCount);
      for (const key of ['create', 'skipPreflight', 'queued', 'creating', 'finishSetup']) {
        const action = row(source[key]), matched = count(action.count);
        const visible = count(action.visible), disabled = count(action.disabled);
        assert(matched <= buttonCount && visible <= matched && disabled <= matched);
        actions[key] = { count: matched, visible, disabled };
      }
      assert(typeof value.launch === 'string' && ['checked', 'unchecked', 'missing', 'other'].includes(value.launch));
      const authorityNotices = count(value.authorityNotices);
      const role: unknown = authorityNotices === 1
        ? Object.getOwnPropertyDescriptor(value, 'authorityRole')?.value : undefined;
      const marker: unknown = authorityNotices === 1
        ? Object.getOwnPropertyDescriptor(value, 'authorityMarker')?.value : undefined;
      const authority = { role: role === 'status' || role === 'alert' ? role : 'unknown',
        ...row(JSON.parse(readProviderLaunchAuthorityMarker(marker))) };
      const gates = (input: unknown): string | undefined => typeof input === 'string' && /^[a-z-]+(,[a-z-]+)*$/.test(input) && input.length <= 200 ? input : undefined;
      const oneOf = (input: unknown, allowed: string[]): string | undefined => typeof input === 'string' && allowed.includes(input) ? input : undefined;
      const rawSubmit = value.submit === undefined || value.submit === null ? undefined : row(value.submit);
      const submit = rawSubmit === undefined ? undefined : {
        state: oneOf(rawSubmit.state, ['ready', 'pending', 'blocked']),
        prepare: oneOf(rawSubmit.prepare, ['idle', 'loading', 'ready', 'failed']),
        gates: rawSubmit.gates === '' ? '' : gates(rawSubmit.gates) };
      facts = { status: 'observed', pageCount, buttonCount, actions, launch: value.launch,
        ...(submit === undefined ? {} : { submit }),
        alerts: count(value.alerts), invalid: count(value.invalid),
        authorityNotices, spinners: count(value.spinners), authority };
    }
  } catch { /* Read/owner/shape failure stays unknown; never substitute absent controls. */ }
  const retained = { action, schemaVersion: 1, ...facts };
  let serialized: string | undefined;
  try { serialized = JSON.stringify(retained); }
  catch { /* Serialization cannot replace the original failed action. */ }
  try { options.step(retained); }
  catch { /* Artifact retention cannot replace the original failed action. */ }
  try { if (serialized !== undefined) console.error('TEST_WINDOWS_CREATE_FAILURE ' + serialized); }
  catch { /* Diagnostic output cannot replace the original failed action. */ }
  throw failure;
}

/** Windows product proof: native focus is observed by Win32, never emulated by Chromium. */
export function createWindowsProductHostUi(cdp: UiCdpPort, options: {
  projectPath: string;
  assertOwnedRenderer(): void;
  step(value: Row): void;
  wait(label: string, read: () => Promise<unknown>, timeoutMs?: number): Promise<unknown>;
}) {
  const ui = createDesktopUiControls(cdp, { ...options, nativeFocus: true });
  const known = new Map<string, WindowsHostTeam>();
  const own = (team: WindowsHostTeam) => {
    options.assertOwnedRenderer();
    assert.equal(known.get(team.key), team, 'Only this fixture\'s original UI-created Teams are eligible');
  };
  const selected = async (team: WindowsHostTeam) => {
    own(team);
    assert.equal(await cdp.evaluate('window.__agentTeamsDevStore?.getState().selectedTeamName'),
      team.key, 'Original Team selection changed before physical input');
  };
  const replace = async (selector: string, text: string, label: string) => {
    await ui.scrollTo(selector, label);
    await ui.click(selector, label);
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65,
      commands: ['selectAll'],
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65,
    });
    await cdp.send('Input.insertText', { text });
  };
  const checked = async (selector: string, desired: boolean, label: string) => {
    await ui.scrollTo(selector, label);
    const target = desired ? 'checked' : 'unchecked';
    const state = await cdp.evaluate(`document.querySelector(${desktopJsLiteral(selector)})?.getAttribute('data-state')`);
    assert.ok(state === 'checked' || state === 'unchecked', label);
    if (state !== target) await ui.click(selector, label);
    await ui.waitRead(`document.querySelector(${desktopJsLiteral(selector)})?.getAttribute('data-state')===${desktopJsLiteral(target)}`,
      label + ' retained');
  };
  const sonnet = async (scope: string) => {
    const toggle = scope + ' button[aria-label*=" provider,"]';
    await ui.scrollTo(toggle, 'original Claude model selector');
    if (!await cdp.evaluate(`Boolean(document.querySelector(${desktopJsLiteral(scope + ' [data-testid="team-model-selector-provider-nav-anthropic"]')}))`))
      await ui.click(toggle, 'expand original Claude model selector');
    const provider = scope + ' [data-testid="team-model-selector-provider-nav-anthropic"]';
    await ui.scrollTo(provider, 'original Claude provider');
    await ui.click(provider, 'select original Claude provider');
    const picker = scope + ' [data-testid="team-model-selector-provider-tabs"]:has([data-testid="team-model-selector-provider-nav-anthropic"][data-state="active"]) + div';
    const selector = picker + ' [data-testid="team-model-selector-model-grid"] [data-testid="team-model-selector-model-option"]';
    const choice = selector + ':is([data-model-id="claude-sonnet-4-6"],[data-model-id="sonnet"])';
    // Provider readiness and grid stability share the original read deadline.
    await cdp.evaluate('delete window.__sonnetListStable');
    await ui.waitRead(windowsModelStabilityExpression(choice, provider,
      picker + ' [data-testid="team-model-selector-model-grid"]'), 'original Claude model list stable');
    await ui.scrollTo(choice, 'original Sonnet 4.6 model', undefined, 12, { visibleOnly: true });
    await ui.click(choice, 'select original Sonnet 4.6 model');
    const selectedModel = await ui.waitRead(`(() => {const rows=[...document.querySelectorAll(${desktopJsLiteral(choice)})].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;});return rows.length===1&&rows[0].getAttribute('aria-pressed')==='true'?rows[0].getAttribute('data-model-id'):null;})()`,
      'original Sonnet 4.6 retained');
    assert.ok(selectedModel === 'claude-sonnet-4-6' || selectedModel === 'sonnet');
    await ui.scrollTo(toggle, 'original configured Claude selector');
    await ui.click(toggle, 'collapse original configured Claude selector');
    return selectedModel;
  };
  const selectTeam = async (team: WindowsHostTeam) => {
    own(team);
    if (await cdp.evaluate('window.__agentTeamsDevStore?.getState().selectedTeamName') !== team.key) {
      await ui.click('button[aria-label="More actions"]', 'original application menu');
      await ui.click('button', 'original Teams list', 'Teams');
      const card = '[role="button"][data-team-name=' + desktopJsLiteral(team.key) + ']';
      await ui.scrollTo(card, 'exact original Host Team card');
      await ui.click(card, 'select exact original Host Team card');
      await ui.waitRead(`window.__agentTeamsDevStore?.getState().selectedTeamName===${desktopJsLiteral(team.key)}`,
        'exact Host Team selected');
    }
    await selected(team);
    if (await cdp.evaluate('Boolean(document.querySelector(\'button[aria-label="Back to chats"]\'))'))
      await ui.click('button[aria-label="Back to chats"]', 'original Back to chats');
  };
  const readTeam = async (team: WindowsHostTeam) => {
    own(team);
    const value = await readWindowsHostTeam(cdp, team);
    own(team);
    assert.equal(typeof value.runtime.runId, 'string');
    const run = parseHostTeamRunId(value.runtime.runId as string);
    assert.equal(run.handleId, parseHostTeamSelectionKey(team.key));
    assert.equal(run.launchId, team.launchId, 'The original native run cannot be replaced');
    return value;
  };
  const createTeam = async (name: string, initial: {
    memberName?: 'alice' | 'worker';
    prompt?: string;
    createTimeoutMs?: 180_000 | 240_000;
    deferAliveRead?: true;
  } = {}): Promise<WindowsHostTeam> => {
    assert.match(name, /^test-opencode-[a-z0-9-]+$/);
    const memberName = initial.memberName ?? 'alice';
    assert.ok(memberName === 'alice' || memberName === 'worker');
    const prompt = initial.prompt ??
      'Disposable Windows product E2E. Do not use tools or access files unless an explicit WIN_NATIVE_TOOL directive arrives.';
    assert.ok(prompt.length > 0 && prompt.length <= 4096 && !prompt.includes('\0'));
    const createTimeoutMs = initial.createTimeoutMs ?? 180_000;
    assert.ok(createTimeoutMs === 180_000 || createTimeoutMs === 240_000);
    await openOriginalCreateForm(cdp, ui, options.projectPath, name);
    const create = '[data-testid="create-team-page"]';
    const createActionText = ['Create', 'Skip preflight and create'] as const;
    await checked(create + ' #sync-models-with-lead', false, 'original independent member models');
    await sonnet(create);
    const optional = row(await ui.waitRead(`(() => {
      const rows=[...document.querySelectorAll(${desktopJsLiteral(create + ' button[aria-controls]')})]
        .filter(e=>e.textContent.includes('Optional launch settings'));
      return rows.length===1?{id:rows[0].getAttribute('aria-controls'),expanded:rows[0].getAttribute('aria-expanded')}:null;
    })()`, 'original optional launch settings'));
    if (optional.expanded !== 'true')
      await ui.click(create + ' button[aria-controls=' + desktopJsLiteral(optional.id) + ']', 'expand original launch settings');
    await ui.scrollTo(create + ' #team-project-context-mode', 'original history mode');
    await ui.click(create + ' #team-project-context-mode', 'choose original shared project history');
    await ui.click('[role="option"]', 'original shared project mode', 'Shared across projects');
    await ui.waitRead(`document.querySelector(${desktopJsLiteral(create + ' #team-project-context-mode')})?.textContent.includes('Shared across projects')`,
      'original shared project history retained');
    await checked(create + ' #create-skip-permissions', true, 'original disposable-project permissions');
    await replace(create + ' #team-prompt', prompt, 'original disposable-project prompt');
    await checked(create + ' #launch-team', true, 'original immediate launch');
    await ui.scrollTo(create + ' button[aria-label="Edit as JSON"]', 'original member editor');
    await ui.click(create + ' button[aria-label="Edit as JSON"]', 'open original member JSON editor');
    await replace(create + ' .cm-editor .cm-content .cm-line:first-child', JSON.stringify([
      { name: memberName, providerId: 'anthropic', model: 'claude-sonnet-4-6',
        role: memberName === 'worker' ? 'Test worker' : 'Disposable Windows E2E teammate' },
    ], null, 2), 'original member configuration');
    await ui.waitRead(`document.querySelector(${desktopJsLiteral(create + ' [data-role="member-row"] input[aria-label="Member 1 name"]')})?.value===${desktopJsLiteral(memberName)}`,
      'one original member definition');
    try { await ui.scrollTo(create + ' button', 'original Create action', createActionText); }
    catch (error) { await retainWindowsCreateFailure(cdp, options, error); }
    await ui.click(create + ' button', 'create original Host Team once', createActionText);
    try { await ui.waitRead(`!document.querySelector(${desktopJsLiteral(create + ' #team-name')})`, 'original Create completed', createTimeoutMs); }
    catch (error) { await retainWindowsCreateFailure(cdp, options, error, 'create-completion-unavailable'); }
    // Selection moves to the created Team after the dialog closes; until then it still names an earlier Team.
    const key = await ui.waitRead(`(() => {const known=new Set(${desktopJsLiteral([...known.keys()])});const key=window.__agentTeamsDevStore?.getState().selectedTeamName;return typeof key==='string'&&key.startsWith('host-team:')&&!known.has(key)?key:null;})()`,
      'normal Host-created Team selected');
    assert.equal(typeof key, 'string');
    parseHostTeamSelectionKey(key as string);
    const runId = await options.wait('original Host launch becomes observable', async () => {
      const runtime = row(await cdp.evaluate(`(async()=>{
        const {api}=await import('/api/index.ts');
        return api.teams.getTeamAgentRuntime(${desktopJsLiteral(key)});
      })()`));
      assert.equal(runtime.teamName, key, 'Runtime read must retain the Host handle');
      return typeof runtime.runId === 'string' ? runtime.runId : false;
    }, createTimeoutMs);
    assert.equal(typeof runId, 'string');
    const run = parseHostTeamRunId(runId as string);
    assert.equal(run.handleId, parseHostTeamSelectionKey(key as string));
    const team = Object.freeze({ key: key as string, name, runId: runId as string,
      launchId: run.launchId });
    assert.ok(!known.has(team.key), 'Create must return a fresh ordinary Host owner');
    known.set(team.key, team);
    if (!initial.deferAliveRead)
      await options.wait('ordinary Host Team becomes alive', async () => (await readTeam(team)).alive, 180_000);
    return team;
  };
  const addMember = async (team: WindowsHostTeam, name: string) => {
    await selectTeam(team);
    const before = await readTeam(team);
    assert.equal(row(before.runtime.members)[name], undefined, 'Added member must be new');
    await ui.scrollTo('[data-section-id="team"] button[aria-label="Add"]', 'original Add Members');
    await selected(team);
    await ui.click('[data-section-id="team"] button[aria-label="Add"]', 'open original Add Members');
    await replace('[role="dialog"] input[aria-label="Member 1 name"]', name, 'original new member name');
    await sonnet('[role="dialog"]');
    await ui.scrollTo('[role="dialog"] > div:last-child > button', 'original Add submit', 'Add member');
    await selected(team);
    await ui.click('[role="dialog"] > div:last-child > button', 'add original member once', 'Add member');
    try {
      await ui.waitRead('!document.querySelector(\'[role="dialog"] input[aria-label="Member 1 name"]\')',
        'original Add completed', 180_000);
    } catch (error) {
      // TEST-only evidence: the still-open Add dialog shows whether Add is pending, refused or never submitted.
      const visible = await cdp.evaluate('document.querySelector(\'[role="dialog"]\')?.innerText?.slice(-800) ?? null')
        .catch(() => null);
      throw new Error(`${String(error)}; Add dialog: ${JSON.stringify(typeof visible === 'string' ? visible : null)}`);
    }
    await options.wait('original added Host member ready', async () => {
      const member = row((await readTeam(team)).runtime.members)[name];
      return member && row(member).alive === true;
    }, 180_000);
  };
  const sendMember = async (team: WindowsHostTeam, member: string, text: string) => {
    await selectTeam(team);
    const before = await readTeam(team);
    assert.equal(row(row(before.runtime.members)[member]).alive, true, 'Original addressed member must be alive');
    const label = member === 'team-lead' ? 'lead' : member;
    await ui.click('button[aria-label^=' + desktopJsLiteral(label + ',') + ']', 'original addressed member thread');
    await ui.click('.message-composer-action-modes button[role="radio"]', 'original Do mode', 'Do');
    await selected(team);
    await ui.click('.message-composer-flat-layout textarea', 'original addressed Composer');
    await cdp.send('Input.insertText', { text });
    await ui.waitRead(`document.querySelector('.message-composer-flat-layout textarea')?.value===${desktopJsLiteral(text)}`,
      'original addressed input retained');
    await selected(team);
    await ui.click('button.message-composer-send-button', 'send original addressed input once', 'Send');
    await ui.waitRead("document.querySelector('.message-composer-flat-layout textarea')?.value===''",
      'original addressed input accepted', 60_000);
  };
  const restartMember = async (team: WindowsHostTeam, member: string) => {
    assert.ok(member !== 'team-lead' && member.length > 0 && member.length <= 128);
    await selectTeam(team);
    const before = await readTeam(team);
    const original = row(row(before.runtime.members)[member]);
    const generation = readWindowsHostMemberGeneration(original);
    assert.equal(original.restartable, true, 'Original Host member must allow ordinary Restart');
    await ui.scrollTo('[data-section-id="team"] [role="button"] span', 'original member detail', member);
    await selected(team);
    await ui.click('[data-section-id="team"] [role="button"] span', 'open original member detail', member);
    await ui.waitRead(`document.querySelector('[role="dialog"] h2')?.textContent?.trim()===${desktopJsLiteral(member)}`,
      'exact original member detail');
    await ui.scrollTo('[role="dialog"] button', 'original member Restart', 'Restart');
    await selected(team);
    const current = await readTeam(team);
    assert.equal(current.runtime.runId, before.runtime.runId);
    assert.equal(readWindowsHostMemberGeneration(row(current.runtime.members)[member]), generation,
      'Original member changed before physical Restart');
    await ui.click('[role="dialog"] button', 'restart original member once', 'Restart');
    await ui.waitRead(`(() => {const dialog=document.querySelector('[role="dialog"]');
      if(dialog?.querySelector('h2')?.textContent?.trim()!==${desktopJsLiteral(member)})return false;
      const buttons=[...dialog.querySelectorAll('button')].filter(button=>button.textContent.trim()==='Restart');
      return buttons.length===1&&!buttons[0].disabled;})()`, 'original Restart operation settled', 240_000);
    const readyDeadline = Date.now() + 180_000;
    const after = row(await options.wait('new original Host member generation', async () => {
      const observed = await readTeam(team);
      assert.equal(observed.runtime.runId, before.runtime.runId);
      const entry = row(observed.runtime.members)[member];
      if (!entry || row(entry).alive !== true || row(entry).runtimeGeneration === generation) return false;
      readWindowsHostRestartGeneration(before.runtime, observed.runtime, member);
      return observed.runtime;
    }, 180_000));
    const newGeneration = readWindowsHostRestartGeneration(before.runtime, after, member);
    await selected(team);
    await ui.click('[role="dialog"] button', 'close original member detail', 'Close');
    await ui.waitRead('!document.querySelector(\'[role="dialog"]\')', 'original member detail closed');
    return { generation, newGeneration, readyDeadline };
  };
  const stopTeam = async (team: WindowsHostTeam) => {
    await selectTeam(team);
    await ui.scrollTo('button[aria-label="Stop"]', 'original whole Team Stop');
    await selected(team);
    await ui.click('button[aria-label="Stop"]', 'stop original Host Team once', 'Stop');
  };
  return { createTeam, addMember, selectTeam, sendMember, restartMember, stopTeam, readTeam };
}
