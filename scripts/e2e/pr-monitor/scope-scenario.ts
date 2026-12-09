import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { TEST_CONTEXT_ID } from './context-fixture.ts';
import { qualifyPendingRevocation } from './revocation-scenario.ts';
import { boardRoot, hostButton, projectSection } from './scenario.ts';
import { isRecord, VisualBoard } from './visual-driver.ts';
import { desktopJsLiteral } from './desktopJsLiteral.ts';

import type { LocalEvidenceFixture } from './local-evidence-fixture.ts';
import type { NativeScenario } from './scenario.ts';

export async function qualifyProjectScope(
  s: NativeScenario,
  input: {
    primary: LocalEvidenceFixture;
    secondary: LocalEvidenceFixture;
    firstTab: string;
  }
): Promise<string[]> {
  const cdp = s.client();
  const { primary, secondary, firstTab } = input;
  const projectId = async (directory: string) => {
    const value = await cdp.evaluate(
      `(async()=>{const groups=await window.electronAPI.getRepositoryGroups();return groups.flatMap(g=>g.worktrees).find(w=>w.path===${desktopJsLiteral(directory)})?.id;})()`
    );
    assert(typeof value === 'string', 'Registered owned project missing');
    return value;
  };
  const openTeam = async (team: string, directory: string) => {
    await cdp.evaluate(
      `window.__agentTeamsDevStore.getState().openTeamTab(${desktopJsLiteral(team)},${desktopJsLiteral(directory)})`
    );
    // The sidebar repeats the team attribute but does not own the header action.
    const action = `Array.from(document.querySelectorAll('[data-team-name]')).find((element) => element.getAttribute('data-team-name') === ${desktopJsLiteral(team)} && element.querySelector('[aria-label="Open project pull requests"]'))?.querySelector('[aria-label="Open project pull requests"]')`;
    await cdp.waitFor(action, 'registered team project entry');
    await s.click(action);
  };
  const tabFor = (id: string) =>
    `window.__agentTeamsDevStore.getState().getAllPaneTabs().find(t=>t.type==='pr-monitor'&&t.contextId==='local'&&t.projectId===${desktopJsLiteral(id)})`;
  const worktreeId = await projectId(primary.otherWorktree);
  assert.notEqual(worktreeId, s.request.projectId);
  await openTeam(primary.worktreeTeamName, primary.otherWorktree);
  // The native click updates the Zustand store synchronously, but React may not
  // have committed the new pane tab by the time the click helper returns.
  try {
    await cdp.waitFor(`${tabFor(worktreeId)}?.id`, 'separate worktree PR Monitor tab');
  } catch (error) {
    let diagnostics: unknown;
    try {
      const remote = await cdp.evaluate(
        `(async()=>{const s=window.__agentTeamsDevStore.getState();const groups=await window.electronAPI.getRepositoryGroups();return {activeTabId:s.activeTabId,selectedProjectId:s.selectedProjectId,tabs:s.getAllPaneTabs().filter(t=>t.type==='pr-monitor').map(t=>({id:t.id,contextId:t.contextId,projectId:t.projectId})),teamHeaders:Array.from(document.querySelectorAll('[data-team-name]'),e=>({teamName:e.getAttribute('data-team-name'),text:e.innerText??null})),worktrees:groups.flatMap(g=>g.worktrees).map(w=>({id:w.id,path:w.path}))};})()`
      );
      const snapshot = isRecord(remote) ? remote : {};
      const tabs = Array.isArray(snapshot.tabs) ? snapshot.tabs.filter(isRecord) : [];
      const teamHeaders = Array.isArray(snapshot.teamHeaders)
        ? snapshot.teamHeaders.filter(isRecord)
        : [];
      const worktrees = Array.isArray(snapshot.worktrees)
        ? snapshot.worktrees.filter(isRecord)
        : [];
      diagnostics = {
        firstTab,
        worktreeId,
        activeTabId: snapshot.activeTabId ?? null,
        selectedProjectId: snapshot.selectedProjectId ?? null,
        tabs,
        teamHeader:
          teamHeaders.find((entry) => entry.teamName === primary.worktreeTeamName)?.text ?? null,
        worktreeEntries: worktrees
          .filter((entry) => entry.path === primary.otherWorktree)
          .map((entry) => ({ id: entry.id, path: entry.path })),
      };
    } catch {
      diagnostics = { unavailable: 'CDP diagnostics unavailable' };
    }
    throw new Error(
      `Separate worktree PR Monitor tab did not appear: ${JSON.stringify(diagnostics)}`,
      {
        cause: error,
      }
    );
  }
  const worktreeTab = await cdp.evaluate(`${tabFor(worktreeId)}?.id`);
  assert(
    typeof worktreeTab === 'string' && worktreeTab !== firstTab,
    'Separate worktree retargeted the primary project tab'
  );
  const deniedWorktree = await cdp.evaluate(
    `window.electronAPI.prMonitor.list(${desktopJsLiteral({ contextId: 'local', projectId: worktreeId })})`
  );
  assert(
    isRecord(deniedWorktree) &&
      isRecord(deniedWorktree.error) &&
      deniedWorktree.error.kind === 'consent_required',
    'Same remote worktree inherited another project consent'
  );
  await cdp.evaluate(
    `window.__agentTeamsDevStore.getState().closeTab(${desktopJsLiteral(worktreeTab)})`
  );

  const secondaryId = await projectId(secondary.project);
  await openTeam(secondary.teamName, secondary.project);
  await cdp.waitFor(hostButton('Connect GitHub', 'other-fixture'), 'independent project B consent');
  assert.equal(
    await cdp.evaluate(`Boolean(${boardRoot('other-fixture')})`),
    false,
    'Project A board leaked into unconsented project B'
  );
  const denied = await cdp.evaluate(
    `window.electronAPI.prMonitor.list(${desktopJsLiteral({ contextId: 'local', projectId: secondaryId })})`
  );
  assert(isRecord(denied) && isRecord(denied.error) && denied.error.kind === 'consent_required');
  await s.click(hostButton('Connect GitHub', 'other-fixture'));
  await cdp.waitFor(
    `${boardRoot('other-fixture')}?.innerText.includes('TEST secondary project pull request')`,
    'project B real provider board'
  );
  const secondTab = await cdp.evaluate(`${tabFor(secondaryId)}?.id`);
  assert(typeof secondTab === 'string' && secondTab !== firstTab);
  await openTeam(secondary.secondTeamName, secondary.project);
  assert.equal(await cdp.evaluate('window.__agentTeamsDevStore.getState().activeTabId'), secondTab);
  assert.equal(
    await cdp.evaluate(
      "window.__agentTeamsDevStore.getState().getAllPaneTabs().filter(t=>t.type==='pr-monitor').length"
    ),
    2
  );
  await cdp.evaluate(
    `(()=>{const s=window.__agentTeamsDevStore.getState();s.setActiveTab(${desktopJsLiteral(firstTab)});s.selectProject(${desktopJsLiteral(secondaryId)});})()`
  );
  await cdp.waitFor(
    `${boardRoot()}?.innerText.includes('TEST deterministic pull request')`,
    'A stays bound while B is globally selected'
  );
  assert.equal(
    await cdp.evaluate(`${boardRoot()}.innerText.includes('TEST secondary project pull request')`),
    false
  );
  assert.equal(await cdp.evaluate(`${tabFor(s.request.projectId)}?.id`), firstTab);

  await cdp.evaluate(
    `(()=>{const s=window.__agentTeamsDevStore.getState();const pane=s.getPaneForTab(${desktopJsLiteral(secondTab)});if(typeof pane!=='string')throw new Error('Project B pane is missing');s.splitPane(pane,${desktopJsLiteral(secondTab)},'right');s.setActiveTab(${desktopJsLiteral(firstTab)});})()`
  );
  await cdp.waitFor(
    `Boolean(${boardRoot()})&&Boolean(${boardRoot('other-fixture')})`,
    'two real project panes'
  );
  const primaryBoard = new VisualBoard(cdp, boardRoot());
  const secondaryBoard = new VisualBoard(cdp, boardRoot('other-fixture'));
  const bounds = { a: await primaryBoard.box(), b: await secondaryBoard.box() };
  assert(
    bounds.a.width > 100 && bounds.b.width > 100 && bounds.a.x + bounds.a.width <= bounds.b.x + 1,
    'Project panes overlap or are hidden'
  );
  await primaryBoard.point(primaryBoard.element('.corner'), 'click');
  await primaryBoard.key('j');
  await cdp.waitFor(
    `${boardRoot()}?.querySelector('[aria-label="PR 3"]')`,
    'focused board A keyboard selection'
  );
  assert.equal(
    await cdp.evaluate(
      `Boolean(${boardRoot('other-fixture')}?.querySelector('[aria-label="PR 3"]'))`
    ),
    false,
    'A shortcut affected unfocused B'
  );
  await primaryBoard.key('Escape');
  await secondaryBoard.point(secondaryBoard.element('.corner'), 'click');
  await secondaryBoard.key('j');
  await cdp.waitFor(
    `${boardRoot('other-fixture')}?.querySelector('[aria-label="PR 3"]')`,
    'focused board B keyboard selection'
  );
  assert.equal(
    await cdp.evaluate(`Boolean(${boardRoot()}?.querySelector('[aria-label="PR 3"]'))`),
    false,
    'B shortcut affected unfocused A'
  );
  await secondaryBoard.key('Escape');
  await cdp.screenshot(path.join(s.output, 'e04-two-project-panes.png'));

  // This is a real second registry context with an owned local filesystem root, not an SSH simulation.
  const contexts = await cdp.evaluate('window.electronAPI.context.list()');
  assert(
    Array.isArray(contexts) &&
      contexts.some((context: unknown) => isRecord(context) && context.id === TEST_CONTEXT_ID)
  );
  const revocationChecks = await qualifyPendingRevocation(s, TEST_CONTEXT_ID);
  assert.equal(
    await cdp.evaluate("Boolean(document.querySelector('.inflight-board'))"),
    false,
    'Prior context private board survived switch'
  );
  const oldScope = await cdp.evaluate(
    `window.electronAPI.prMonitor.board(${desktopJsLiteral({ ...s.request, windowStart: new Date(Date.now() - 30 * 60 * 60_000).toISOString() })})`
  );
  assert(
    isRecord(oldScope) && oldScope.ok === false,
    'Old context authority survived main context switch'
  );
  const quiet = (await s.audit()).length;
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal((await s.audit()).length, quiet, 'Retired context issued GitHub reads');
  await cdp.screenshot(path.join(s.output, 'e04-context-masked.png'));
  await cdp.evaluate("window.__agentTeamsDevStore.getState().switchContext('local')");
  await cdp.waitFor(
    "window.__agentTeamsDevStore.getState().activeContextId==='local'&&!window.__agentTeamsDevStore.getState().isContextSwitching",
    'local context restored from existing IndexedDB snapshot'
  );
  assert.equal(
    await cdp.evaluate(`${tabFor(s.request.projectId)}?.id`),
    firstTab,
    'Restored A tab lost its fixed identity'
  );
  assert.equal(
    await cdp.evaluate(`${tabFor(secondaryId)}?.id`),
    secondTab,
    'Restored B tab lost its fixed identity'
  );
  assert.equal(
    await cdp.evaluate("Boolean(document.querySelector('.inflight-board'))"),
    false,
    'Restored context auto-published private cache'
  );
  const restored = await cdp.evaluate(
    `window.electronAPI.prMonitor.list(${desktopJsLiteral(s.request)})`
  );
  assert(
    isRecord(restored) && isRecord(restored.error) && restored.error.kind === 'consent_required',
    'Restored context inherited retired consent'
  );
  await cdp.evaluate(
    `(()=>{const s=window.__agentTeamsDevStore.getState();const pane=s.getPaneForTab(${desktopJsLiteral(secondTab)});if(typeof pane!=='string')throw new Error('Restored project B pane is missing');s.closePane(pane);s.setActiveTab(${desktopJsLiteral(firstTab)});})()`
  );
  await cdp.waitFor(hostButton('Connect GitHub'), 'explicit reconnect after context restoration');
  await s.click(hostButton('Connect GitHub'));
  await cdp.waitFor(
    `${boardRoot()}?.innerText.includes('TEST deterministic pull request')`,
    'revalidated project A after context switch'
  );
  assert.equal(
    await cdp.evaluate(
      `(${projectSection()}).innerText.includes('TEST secondary project pull request')`
    ),
    false
  );
  await writeFile(
    path.join(s.output, 'e04-scope.json'),
    JSON.stringify(
      {
        primaryProject: s.request.projectId,
        secondaryProject: secondaryId,
        otherWorktreeProject: worktreeId,
        primaryTab: firstTab,
        secondaryTab: secondTab,
        bounds,
        contextFixture: {
          id: TEST_CONTEXT_ID,
          type: 'local',
          nativeRegistryAndIpc: true,
          remoteConnection: false,
        },
        restoredTabIdentities: true,
        consentRevalidated: true,
      },
      null,
      2
    )
  );
  return [
    'E04: actual team entries for separate projects/worktree, independent consent, same-project focus, fixed A/B identity and split-pane keyboard isolation; native test-context IPC invalidation and existing IndexedDB tab restoration with private data masked until reconnect',
    ...revocationChecks,
  ];
}
