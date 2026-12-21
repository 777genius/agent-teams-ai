import { desktopJsLiteral } from './desktop-ui-controls.ts';
import assert from 'node:assert/strict';
import type { createDesktopUiControls, UiCdpPort } from './desktop-ui-controls.ts';

type Controls = ReturnType<typeof createDesktopUiControls>;
const record = (v: unknown): Record<string, unknown> => {
  assert(v && typeof v === 'object' && !Array.isArray(v));
  return v as Record<string, unknown>;
};
export const mixedConfiguredMembers = [
  {
    name: 'bob',
    providerId: 'codex',
    role: 'developer',
    workflow: 'TEST mixed codex workflow: use only the supplied business input.',
  },
  {
    name: 'carol',
    providerId: 'opencode',
    role: 'reviewer',
    workflow: 'TEST mixed opencode workflow: use only the supplied business input.',
  },
] as const;
export const mixedDescription = 'TEST mixed Create saved settings and Launch hydration';

async function expand(cdp: UiCdpPort, ui: Controls, title: string, scope = '[role="dialog"]') {
  const value = record(
    await ui.waitRead(
      `(()=>{const rows=[...document.querySelectorAll(${desktopJsLiteral(`${scope} button[aria-controls]`)})].filter(e=>e.textContent.includes(${desktopJsLiteral(title)}));return rows.length===1?{id:rows[0].getAttribute('aria-controls'),expanded:rows[0].getAttribute('aria-expanded')}:null})()`,
      title
    )
  );
  if (value.expanded !== 'true') {
    const selector = `${scope} button[aria-controls=${JSON.stringify(value.id)}]`;
    await ui.scrollTo(selector, title);
    await ui.click(selector, title);
  }
  const expansionState = `document.querySelector(${desktopJsLiteral(`${scope} button[aria-controls=${JSON.stringify(value.id)}]`)})?.getAttribute('aria-expanded')`;
  await ui.waitRead(`${expansionState} === 'true'`, title + ' expanded after one click');
  assert.equal(await cdp.evaluate(expansionState), 'true');
}
export async function replace(
  cdp: UiCdpPort,
  ui: Controls,
  selector: string,
  value: string,
  label: string
) {
  await ui.scrollTo(selector, label);
  await ui.click(selector, label);
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'a',
    code: 'KeyA',
    modifiers: 4,
    commands: ['selectAll'],
  });
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'a',
    code: 'KeyA',
    modifiers: 4,
  });
  await cdp.send('Input.insertText', { text: value });
  await ui.waitRead(
    `document.querySelector(${desktopJsLiteral(selector)})?.value===${desktopJsLiteral(value)}`,
    label + ' retained'
  );
}
export async function checked(cdp: UiCdpPort, ui: Controls, selector: string, value: boolean) {
  await ui.scrollTo(selector, selector);
  const expected = value ? 'checked' : 'unchecked';
  if (
    (await cdp.evaluate(
      `document.querySelector(${desktopJsLiteral(selector)})?.getAttribute('data-state')`
    )) !== expected
  )
    await ui.click(selector, selector);
  await ui.waitRead(
    `document.querySelector(${desktopJsLiteral(selector)})?.getAttribute('data-state')===${desktopJsLiteral(expected)}`,
    selector + ' retained'
  );
}

/** Original controls only. Called before switching the visible Create form to save-only. */
export async function configureMixedCreateSettings(cdp: UiCdpPort, ui: Controls) {
  await ui.scrollTo(
    '[data-testid="create-team-page"] button[aria-label*=" provider,"]',
    'original explicit lead model'
  );
  if (!(await cdp.evaluate(`Boolean(document.querySelector('[data-testid="create-team-page"] #lead-effort'))`)))
    await ui.click(
      '[data-testid="create-team-page"] button[aria-label*=" provider,"]',
      'expand original lead model'
    );
  await ui.scrollTo(
    '[data-testid="create-team-page"] [data-testid="team-model-selector-model-option"][aria-label^="Opus 4.6"]',
    'original Opus4.6 choice'
  );
  await ui.click(
    '[data-testid="create-team-page"] [data-testid="team-model-selector-model-option"][aria-label^="Opus 4.6"]',
    'select original Opus4.6'
  );
  await ui.scrollTo('[data-testid="create-team-page"] button', 'original Medium effort', 'Medium');
  await ui.click('[data-testid="create-team-page"] button', 'select original Medium effort', 'Medium');
  await checked(cdp, ui, '[data-testid="create-team-page"] #lead-limit-context', true);
  const leadSelector = '[data-testid="create-team-page"] button[aria-label*=" provider,"]';
  const leadIdentity = `(()=>{const rows=[...document.querySelectorAll(${desktopJsLiteral(leadSelector)})];return rows.length===1&&/^Anthropic provider, Opus 4\\.6$/i.test(rows[0].getAttribute('aria-label')??'')})()`;
  assert.equal(await cdp.evaluate(leadIdentity), true, 'original explicit Anthropic Opus4.6 retained');
  assert.equal(
    await cdp.evaluate(`document.querySelector('[data-testid="create-team-page"] #lead-effort')?.textContent.trim()`),
    'Medium',
    'original explicit Medium effort retained'
  );
  await ui.scrollTo(leadSelector, 'original configured lead model toggle');
  await ui.click(leadSelector, 'collapse original configured lead model');
  await ui.waitRead(
    // The editor stays mounted after first use; its collapsed parent is hidden.
    `(()=>{const effort=document.querySelector('[data-testid="create-team-page"] #lead-effort');return !effort || effort.getClientRects().length===0})()`,
    'original lead model accordion closed'
  );
  assert.equal(await cdp.evaluate(leadIdentity), true, 'collapsed original lead binding retained');
  await expand(cdp, ui, 'Optional launch settings', '[data-testid="create-team-page"]');
  // Explicit Off preserves a known supported setting, rather than assuming the TEST default.
  await ui.scrollTo(
    '[data-testid="create-team-page"] div:has(> #create-fast-mode) > button',
    'original Fast mode Off',
    'Off'
  );
  await ui.click(
    '[data-testid="create-team-page"] div:has(> #create-fast-mode) > button',
    'original Fast mode Off',
    'Off'
  );
  assert.equal(await cdp.evaluate(leadIdentity), true, 'original lead binding before permissions');
  assert.equal(
    await cdp.evaluate(`(()=>{const rows=[...document.querySelectorAll('[data-testid="create-team-page"] button[aria-controls]')].filter(e=>e.textContent.includes('Optional launch settings'));return rows.length===1&&rows[0].getAttribute('aria-expanded')==='true'})()`),
    true,
    'original launch settings remain expanded before permissions'
  );
  await checked(cdp, ui, '[data-testid="create-team-page"] #create-skip-permissions', true);
  await replace(
    cdp,
    ui,
    '[data-testid="create-team-page"] #team-prompt',
    'NATIVE_TEAM_ONE',
    'original saved initial lead prompt'
  );
  await expand(cdp, ui, 'Optional team details', '[data-testid="create-team-page"]');
  await replace(
    cdp,
    ui,
    '[data-testid="create-team-page"] #team-description',
    mixedDescription,
    'original team description'
  );
  await ui.scrollTo('[data-testid="create-team-page"] button[aria-label="blue"]', 'original blue Team color');
  await ui.click('[data-testid="create-team-page"] button[aria-label="blue"]', 'original blue Team color');
}

/** Check configured intent independently of effective provider recipes. */
export function assertMixedSavedSettings(
  state: Record<string, unknown>,
  workspace: string,
  openCodeModel: string,
  description = mixedDescription
) {
  const settings = record(state.savedSettings);
  for (const [name, value] of Object.entries({
    cwd: workspace,
    prompt: 'NATIVE_TEAM_ONE',
    model: 'claude-opus-4-6',
    effort: 'medium',
    fastMode: 'off',
    limitContext: true,
    skipPermissions: true,
    syncModelsWithLead: false,
    description,
    color: 'blue',
  }))
    assert.equal(settings[name], value, 'saved ' + name);
  assert.ok(settings.allowExperimentalLocalModels === undefined ||
    settings.allowExperimentalLocalModels === false, 'original experimental override remains disabled');
  assert.equal(settings.worktree, undefined, 'lead worktree remains unselected');
  assert.ok(
    settings.extraCliArgs === undefined || settings.extraCliArgs === '',
    'no unqualified global CLI arguments'
  );
  assert(Array.isArray(state.members));
  const members: Record<string, unknown>[] = state.members.map(record);
  for (const expected of mixedConfiguredMembers) {
    const member: Record<string, unknown> | undefined = members.find(
      (row) => row.name === expected.name
    );
    assert(member);
    if (expected.name === 'carol') assert.equal(record(member.settings).model, openCodeModel,
      'saved Carol retains the original materialized Default A');
    for (const [key, value] of Object.entries(expected))
      if (key !== 'name')
        assert.deepEqual(record(member.settings)[key], value, expected.name + ' saved ' + key);
  }
  return structuredClone({
    savedSettings: settings,
    members: state.members
      .map(record)
      .map(({ name, role, settings }) => ({ name, role, settings })),
  });
}

/** Read original Launch controls and its original JSON editor; never inject renderer state. */
export async function assertMixedLaunchHydration(
  cdp: UiCdpPort,
  ui: Controls,
  openCodeModel: string
) {
  // The original Launch form unmounts these controls while its optional section is closed.
  // Open it before inspecting the roster/lead on every first/reopened/stopped readback.
  await expand(cdp, ui, 'Optional launch settings');
  await ui.waitRead(
    `(() => {const rows=[...document.querySelectorAll('[role="dialog"] [data-role="member-row"] input[aria-label^="Member "]')];return rows.length===2&&rows[0].value==='bob'&&rows[1].value==='carol';})()`,
    'both original saved provider rows hydrate after expanding their section'
  );
  const lead = '[role="dialog"] button[aria-label*=" provider,"][aria-label*="Opus 4.6"]';
  await ui.waitRead(
    `Boolean(document.querySelector(${desktopJsLiteral(lead)}))`,
    'saved lead model hydrated'
  );
  if (!(await cdp.evaluate(`Boolean(document.querySelector('[role="dialog"] #lead-effort'))`))) {
    await ui.scrollTo(lead, 'saved lead model controls');
    await ui.click(lead, 'expand saved lead model controls');
  }
  await ui.waitRead(
    `document.querySelector('[role="dialog"] #lead-effort')?.textContent.trim()==='Medium'`,
    'saved lead effort hydrated'
  );
  assert.equal(
    await cdp.evaluate(
      `document.querySelector('[role="dialog"] #lead-limit-context')?.getAttribute('data-state')`
    ),
    'checked'
  );
  await expand(cdp, ui, 'Optional launch settings');
  await ui.waitRead(
    `document.querySelector('[role="dialog"] #dialog-prompt')?.value==='NATIVE_TEAM_ONE'`,
    'saved initial prompt hydrated'
  );
  assert.equal(
    await cdp.evaluate(
      `document.querySelector('[role="dialog"] #dialog-skip-permissions')?.getAttribute('data-state')`
    ),
    'checked'
  );
  assert.equal(
    await cdp.evaluate(
      `document.querySelector('[role="dialog"] #launch-fast-mode')?.textContent.trim()`
    ),
    'Off'
  );
  await ui.scrollTo('[role="dialog"] button[aria-label="Edit as JSON"]', 'original hydrated roster JSON');
  await ui.click('[role="dialog"] button[aria-label="Edit as JSON"]', 'read original hydrated roster JSON');
  const text = await ui.waitRead(
    `document.querySelector('[role="dialog"] .cm-editor .cm-content')?.textContent`,
    'original roster JSON value'
  );
  const rows = JSON.parse(String(text)) as unknown[];
  assert.equal(rows.length, 2);
  for (const expected of mixedConfiguredMembers) {
    const actual = rows.map(record).find((row) => row.name === expected.name);
    assert(actual);
    if (expected.name === 'carol') assert.equal(actual.model, openCodeModel,
      'hydrated Carol retains the original materialized Default A');
    for (const [key, value] of Object.entries(expected))
      assert.deepEqual(actual[key], value, expected.name + ' hydrated ' + key);
  }
  await ui.scrollTo('[role="dialog"] button', 'original roster JSON close control', 'Hide JSON');
  await ui.click('[role="dialog"] button', 'close original roster JSON', 'Hide JSON');
  return { prompt: 'NATIVE_TEAM_ONE', members: rows };
}

/** Passive DOM evidence only; no app action or provider invocation. */
export async function startMixedProgressObservation(cdp: UiCdpPort) {
  await cdp.evaluate(`(()=>{
  window.__TEST_mixedProgress=[];
  const sample=()=>{const text=document.body.innerText.split('\\n').filter(line=>/launch|prepar|ready|online|starting|connecting|Claude|Codex|OpenCode/i.test(line)).join('\\n').slice(0,6000);const rows=window.__TEST_mixedProgress;if(text&&rows.at(-1)?.text!==text&&rows.length<80)rows.push({monotonicMs:Math.round(performance.now()),text});};
  window.__TEST_mixedProgressObserver=new MutationObserver(sample);
  window.__TEST_mixedProgressObserver.observe(document.body,{subtree:true,childList:true,characterData:true});sample();
 })()`);
}
export async function finishMixedProgressObservation(cdp: UiCdpPort) {
  return cdp.evaluate(
    `(()=>{window.__TEST_mixedProgressObserver?.disconnect();return window.__TEST_mixedProgress??[]})()`
  );
}
