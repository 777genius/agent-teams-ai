import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  EXTENSION_USER_SKILL, EXTENSION_PROJECT_SKILL, EXTENSION_USER_BODY,
  EXTENSION_PROJECT_BODY_A, EXTENSION_PROJECT_BODY_B,
} from '../../packages/legacy-agent-host/tests/fixtures/native-claude-extensions/model.ts';
import { captureDesktopNativeExtensionSources } from './desktop-native-extension-consumption-fixture.ts';
import { runDesktopNativeExtensionsUiSmoke } from './desktop-native-extensions-ui-smoke.ts';
import { digest } from './desktop-backend-fixture.ts';
import { createDesktopUiControls, desktopJsLiteral } from './desktop-ui-controls.ts';
import type { UiCdpPort } from './desktop-ui-controls.ts';

type Row = Record<string, unknown>;
const record = (value: unknown): Row => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Row;
};

/** Existing Create/Review/Apply/Edit controls write the two sources later consumed by the native Query. */
export async function prepareDesktopNativeExtensionSkillsUi(
  cdp: UiCdpPort,
  options: { root: string; seed: { subject: string }; evidence: Row; assertOwnedRenderer(): void }
) {
  const { root } = options;
  assert.equal(process.env.LEGACY_DESKTOP_EXTENSIONS_CONSUMPTION_UI, '1');
  const steps: Row[] = [];
  const proof: Row = { status: 'INCOMPLETE', steps };
  options.evidence.nativeExtensionSkillsUi = proof;
  const ui = createDesktopUiControls(cdp, {
    assertOwnedRenderer: options.assertOwnedRenderer, step: row => steps.push(row),
  });
  await ui.observeInput();
  // The saved Team row opens its Team tab; the project catalog gets the workspace through customProjectPaths.
  await ui.clickSidebar(options.seed.subject);
  // The Team tab does not select a project; a user picks one in the original project search.
  // Extensions later takes the project that is selected at the moment it opens.
  const centeredHit = (candidates: string) => '(() => {const rows=' + candidates + ';' +
    'if(rows.length!==1)return null;const e=rows[0],r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);' +
    'return r.width>0&&r.height>0&&hit&&(e===hit||e.contains(hit))?{x,y}:null;})()';
  // The team tab may already carry the workspace project (the palette then scopes to it and lists no
  // projects); only an unselected project needs the original project search.
  // The selection can arrive asynchronously after the Team tab opens (run34: the palette opened already
  // scoped to the project), so give it a bounded moment before falling back to the project search.
  const projectSelected = () => cdp.evaluate('Boolean(window.__agentTeamsDevStore?.getState().selectedProjectId)');
  for (let waited = 0; waited < 10_000 && !await projectSelected(); waited += 250)
    await new Promise<void>(done => setTimeout(done, 250));
  if (!await projectSelected()) {
    await ui.click('button[aria-label="More actions"]', 'open existing More menu for project search');
    await ui.clickExpression(centeredHit(
      '[...document.querySelectorAll(\'button\')].filter(e=>e.querySelector(\':scope > span.flex-1\')?.textContent.trim()==="Search")'),
      'open original project search');
    await ui.clickExpression(centeredHit(
      '[...document.querySelectorAll(\'[role="presentation"] button\')].filter(e=>e.querySelector(\'.truncate.text-sm\')?.textContent.trim()==="workspace")'),
      'select the original workspace project');
  }
  await ui.waitRead('Boolean(window.__agentTeamsDevStore?.getState().selectedProjectId)', 'workspace project is selected');
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await ui.waitRead('!document.querySelector(\'[role="presentation"] input\')', 'project search is closed');
  await runDesktopNativeExtensionsUiSmoke(cdp, { ...options, pluginPhase: 'install' });
  // The install phase leaves the Extensions page scrolled to the plugin card.
  await ui.scrollTo('[role="tab"]', 'reveal original Skills tab for the selected project', 'Skills');
  await ui.click('[role="tab"]', 'open original Skills tab for the selected project', 'Skills');
  const fill = async (selector: string, text: string) => {
    await ui.scrollTo(selector, 'reveal original skill field ' + selector);
    await ui.click(selector, 'focus original skill field ' + selector);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA',
      modifiers: 4, commands: ['selectAll'] });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 4 });
    await cdp.send('Input.insertText', { text });
    await ui.waitRead('document.querySelector(' + desktopJsLiteral(selector) + ')?.value===' +
      desktopJsLiteral(text), 'exact original field value');
  };
  const escape = async () => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  };
  const journal = async () => {
    const directory = join(root, 'hoststore/management-commands');
    const names = (await readdir(directory)).filter(name => /^[a-f0-9]{64}\.json$/u.test(name));
    assert.ok(names.length <= 16);
    return Promise.all(names.sort().map(async name =>
      record(JSON.parse(await readFile(join(directory, name), 'utf8')))));
  };
  const mutations: Row[] = [];
  const body = (marker: string) => '1. ' + marker +
    '\n2. Arguments: $ARGUMENTS\n3. Use the captured Team message_send tool for the requested TEST reply.';
  const readSource = async (path: string, marker: string) => {
    const until = Date.now() + 25_000;
    for (;;) {
      options.assertOwnedRenderer();
      const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
      if (text.includes(marker)) return text;
      assert.ok(Date.now() < until, 'original skill mutation did not publish; no retry');
      await new Promise<void>(done => setTimeout(done, 100));
    }
  };
  const completed = async (before: Row[], scope: 'user' | 'project', path: string, marker: string) => {
    const text = await readSource(path, marker);
    const until = Date.now() + 25_000;
    let after = await journal();
    while (!after.some(row => !before.some(original => original.commandId === row.commandId) && row.phase === 'completed')) {
      options.assertOwnedRenderer();
      assert.ok(Date.now() < until, 'original skill receipt did not complete; mutation is not repeated');
      await new Promise<void>(done => setTimeout(done, 100));
      after = await journal();
    }
    const added = after.filter(row => !before.some(original => original.commandId === row.commandId));
    assert.equal(added.length, 1);
    assert.equal(added[0]!.kind, 'skill.mutation');
    assert.equal(added[0]!.phase, 'completed');
    assert.equal(added[0]!.scope, scope);
    assert.equal(added[0]!.rootKind, 'claude');
    for (const original of before)
      assert.deepEqual(after.find(row => row.commandId === original.commandId), original);
    mutations.push({ commandId: added[0]!.commandId, scope, sourceSha256: digest(text) });
    return text;
  };
  const userPath = join(root, 'native-claude/config/skills', EXTENSION_USER_SKILL, 'SKILL.md');
  const projectPath = join(root, 'workspace/.claude/skills', EXTENSION_PROJECT_SKILL, 'SKILL.md');
  for (const selected of [
    { scope: 'user' as const, name: EXTENSION_USER_SKILL, marker: EXTENSION_USER_BODY, path: userPath },
    { scope: 'project' as const, name: EXTENSION_PROJECT_SKILL, marker: EXTENSION_PROJECT_BODY_A, path: projectPath },
  ]) {
    const before = await journal();
    await ui.click('button', 'Create Skill through original control', 'Create Skill');
    await ui.waitRead('Boolean(document.querySelector("#skill-scope"))', 'original scope selector');
    await ui.click('#skill-scope', 'choose original skill scope');
    try {
      await ui.waitRead('[...document.querySelectorAll(\'[role="option"]\')].some(e=>' +
        'e.textContent.trim().startsWith("Project: ")&&!e.hasAttribute("data-disabled")&&e.getAttribute("aria-disabled")!=="true")',
        'actual selected project is available for project skills');
    } catch (error) {
      // TEST-only evidence: why the Extensions tab has no project (tab projectId vs loaded project lists).
      proof.projectUnavailableFacts = await readExtensionsProjectFacts(cdp);
      throw error;
    }
    if (selected.scope === 'user') await ui.click('[role="option"]', 'select original user scope', 'User');
    else await ui.clickExpression('(() => {const rows=[...document.querySelectorAll(\'[role="option"]\')]' +
      '.filter(e=>e.textContent.trim().startsWith("Project: ")&&!e.hasAttribute("data-disabled"));' +
      'if(rows.length!==1)return null;const e=rows[0],r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);' +
      'return r.width>0&&r.height>0&&hit&&(e===hit||e.contains(hit))?{x,y}:null;})()',
      'select original project scope');
    await fill('#skill-name', selected.name);
    await fill('#skill-folder', selected.name);
    await fill('#skill-description', 'TEST R10 ' + selected.scope + ' skill created through original UI');
    await fill('#skill-steps', body(selected.marker));
    await ui.click('[role="dialog"] button', 'review original skill create', 'Review And Create');
    await ui.waitRead('document.body.innerText.includes("Review skill changes")&&document.body.innerText.includes(' +
      desktopJsLiteral(selected.path.slice(0, -'/SKILL.md'.length)) + ')', 'review binds the exact chosen native root');
    await ui.click('[role="dialog"] button', 'confirm original skill create once', 'Create Skill');
    await completed(before, selected.scope, selected.path, selected.marker);
    await ui.waitRead('!document.querySelector("#skill-name")&&document.body.innerText.includes(' +
      desktopJsLiteral(selected.name) + ')', 'created skill is visible');
    await escape();
  }
  await fill('input[placeholder="Search by skill name or what it helps with..."]', EXTENSION_PROJECT_SKILL);
  await ui.clickExpression('(() => {const rows=[...document.querySelectorAll(".skills-grid button")]' +
    '.filter(e=>e.querySelector("h3")?.textContent.trim()===' + desktopJsLiteral(EXTENSION_PROJECT_SKILL) +
    ');if(rows.length!==1)return null;const e=rows[0],r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);' +
    'return r.width>0&&r.height>0&&hit&&(e===hit||e.contains(hit))?{x,y}:null;})()',
    'open the original project skill card');
  await ui.click('[role="dialog"] button', 'edit original project skill', 'Edit Skill');
  const beforeEdit = await journal();
  await fill('#skill-steps', body(EXTENSION_PROJECT_BODY_B));
  await ui.click('[role="dialog"] button', 'review project body B', 'Review And Save');
  await ui.waitRead('document.body.innerText.includes(' + desktopJsLiteral(EXTENSION_PROJECT_BODY_B) + ')',
    'original edit review shows B');
  await ui.click('[role="dialog"] button', 'save project body B once', 'Save Skill');
  const edited = await completed(beforeEdit, 'project', projectPath, EXTENSION_PROJECT_BODY_B);
  assert.equal(edited.includes(EXTENSION_PROJECT_BODY_A), false);
  await ui.waitRead('!document.querySelector("#skill-steps")', 'original edit completed');
  await escape();
  const sources = await captureDesktopNativeExtensionSources(root);
  proof.mutations = mutations;
  proof.namespaceSha256 = sources.namespaceSha256;
  proof.installedPlugin = sources.plugin;
  proof.skillSources = mutations.map(row => ({ commandId: row.commandId, scope: row.scope,
    sourceSha256: row.sourceSha256 }));
  proof.status = 'PASS';
  await ui.clickSidebar(options.seed.subject);
  return sources;
}

/** Read-only renderer snapshot used only when the project scope is unavailable. */
async function readExtensionsProjectFacts(cdp: UiCdpPort): Promise<unknown> {
  const expression = `(() => {
    try {
      const store = window.__agentTeamsDevStore;
      if (!store) return { store: false };
      const s = store.getState();
      const panes = Array.isArray(s.paneLayout?.panes) ? s.paneLayout.panes : [];
      const tabs = panes.flatMap(p => (p.tabs || []).map(t => ({ paneId: p.id, id: t.id, type: t.type,
        projectId: t.projectId ?? null, teamName: t.teamName ?? null })));
      const projects = Array.isArray(s.projects) ? s.projects : [];
      const groups = Array.isArray(s.repositoryGroups) ? s.repositoryGroups : [];
      return { store: true, activeContextId: s.activeContextId ?? null,
        selectedProjectId: s.selectedProjectId ?? null, selectedTeamName: s.selectedTeamName ?? null,
        focusedPaneId: s.paneLayout?.focusedPaneId ?? null, tabs: tabs.slice(0, 16),
        projectsCount: projects.length, projects: projects.slice(0, 8).map(p => ({ id: p.id, name: p.name, path: p.path })),
        groupsCount: groups.length,
        worktrees: groups.flatMap(g => g.worktrees || []).slice(0, 8).map(w => ({ id: w.id, name: w.name, path: w.path })),
        projectsLoading: s.projectsLoading ?? null, projectsError: s.projectsError ?? null,
        scopeOptions: [...document.querySelectorAll('[role="option"]')].map(e => e.textContent.trim().slice(0, 120)),
        projectBadge: document.body.innerText.match(/Project unavailable|\\d+ project/g) };
    } catch (error) { return { error: String(error).slice(0, 200) }; }
  })()`;
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true }).catch((error: unknown) =>
    ({ failure: String(error).slice(0, 200) }));
  return (result as { result?: { value?: unknown } }).result?.value ?? result;
}
