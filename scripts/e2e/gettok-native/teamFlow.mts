import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { retainDiagnosticEvidence } from './diagnosticEvidence.mts';
import {
  assertNativeGatewayDetachRetained,
  assertNativeGatewayReceiptRestored,
  captureNativeGatewayReceipt,
  captureNativeAddIntentBaseline,
  observeNativeAddIntent,
  observeNativeGatewayDetachCommit,
  readNativeGatewayStore,
  type NativeAddIntentBaseline,
  type NativeAddOwner,
  type NativeGatewayDetach,
} from './gatewayDraftProof.mts';
import {
  captureLaunchDialogEvidence,
  captureNativeLaunchAcceptanceFailure,
  captureNativeLaunchDiagnostics,
  launchDialogChecking,
  launchDialogError,
  readLaunchDialog,
} from './launchDiagnostics.mts';
import {
  createNativeReadinessObserver,
  type NativeReadinessObservation,
  type NativeReadinessPhase,
} from './readinessDiagnostics.mts';
import {
  HOST_READ_POLL_PAUSE_MS,
  HOST_RUNTIME_POLL_PAUSE_MS,
  invoke,
  invokeBounded,
  nativeSnapshot,
  poll,
  POLL_TIMEOUT_MS,
  withDeadline,
  type DesktopFixture,
  type Locator,
  type NativeFixture,
  type NativeHostTeam,
  type Page,
} from './support.mts';
import {
  hostTeamSelectionKey,
  isHostTeamSelectionKey,
  parseHostTeamSelectionKey,
} from '../../../src/features/agent-backend/contracts/teamSelection.ts';
import {
  isHostTeamRunId,
  parseHostTeamRunId,
} from '../../../src/features/agent-backend/contracts/teamRunSelection.ts';
import { LAUNCH_CAPTURE_BUDGET_MS } from '../../../packages/legacy-agent-host/src/management/readinessEpoch.ts';
import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections.ts';
import type { BackendOperationResult } from '../../../src/features/agent-backend/contracts/operations.ts';
import type { GatewayMemberBindingDto } from '../../../src/features/gateway-provider/contracts/index.ts';
import type { TeamProjectContextView } from '../../../src/features/team-project-context/contracts/index.ts';
import type {
  TeamAgentRuntimeSnapshot,
  TeamCreateRequest,
  TeamProvisioningProgress,
} from '../../../src/shared/types/team.ts';
export const ordinaryProvider = 'native-e2e-ordinary';
export const managedMember = 'metered';
export const exhaustionMember = 'exhaustion';
export const ordinaryMember = 'ordinary';

const LAUNCH_DIALOG_FAILURE_GRACE_MS = 60_000;
export async function configureOrdinaryRuntime(
  desktop: DesktopFixture,
  fixture: NativeFixture,
  upstream: string,
  credential: string
): Promise<void> {
  desktop.secrets.push(credential);
  const configDir = path.join(desktop.dirs.home, '.config', 'opencode');
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  await writeFile(
    path.join(configDir, 'opencode.json'),
    JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      model: `${ordinaryProvider}/${fixture.modelId}`,
      small_model: `${ordinaryProvider}/${fixture.modelId}`,
      provider: {
        [ordinaryProvider]: {
          npm: '@ai-sdk/openai-compatible',
          name: 'Native fixture ordinary',
          options: { baseURL: upstream + '/v1', apiKey: credential },
          models: {
            [fixture.modelId]: {
              name: 'Native fixture ordinary ' + fixture.modelId,
              limit: { context: 131072, output: 8192 },
              cost: { input: 1000, output: 0 },
              tool_call: true,
            },
          },
        },
      },
    }),
    { mode: 0o600 }
  );
  // The Host profile carries only public provider settings (stripProviderSecrets) and gives
  // OpenCode its own config directory, so the config key above never reaches the Host server.
  // Host captures this original XDG_DATA_HOME auth source and imports the selected credential
  // into the owned V2 server namespace. The config key stays: Main's credential-backed classification
  // performs no direct endpoint probes and keeps the upstream arrival counts exact.
  const dataDir = path.join(desktop.dirs.data, 'opencode');
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  await writeFile(
    path.join(dataDir, 'auth.json'),
    JSON.stringify({ [ordinaryProvider]: { type: 'api', key: credential } }),
    { mode: 0o600, flag: 'wx' }
  );
  await writeFile(
    path.join(desktop.dirs.claude, 'agent-teams-config.json'),
    JSON.stringify({
      general: {
        appLocale: 'en',
        agentLanguage: 'en',
        theme: 'dark',
        defaultTab: 'dashboard',
        // The disposable project has no session history before its first Launch.
        customProjectPaths: [desktop.dirs.sandbox],
      },
    }),
    { mode: 0o600 }
  );
}
/** Observe the actual persisted project catalog; never fabricate renderer project state. */
export async function waitForFixtureProject(desktop: DesktopFixture): Promise<void> {
  const project = JSON.stringify(desktop.dirs.sandbox);
  await withDeadline(
    'load native fixture project catalog',
    () =>
      desktop.page.evaluate(`(() => {
        const state = window.__agentTeamsDevStore.getState();
        if (state.activeContextId !== 'local') throw new Error('Fixture requires local context');
        return state.fetchRepositoryGroups();
      })()`),
    30_000
  );
  await poll(
    'native fixture project in the committed catalog',
    () =>
      desktop.page.evaluate<boolean>(`(() => {
        const state = window.__agentTeamsDevStore.getState();
        if (state.activeContextId !== 'local' || state.repositoryGroupsError)
          throw new Error('Fixture project catalog unavailable');
        return !state.isContextSwitching &&
          state.repositoryGroupsInitialized && !state.repositoryGroupsLoading &&
          state.repositoryGroups.some(group => group.worktrees.some(worktree => worktree.path === ${project}));
      })()`),
    30_000
  );
}

export function bindings(page: Page, team: string): Promise<GatewayMemberBindingDto[]> {
  return invokeBounded(page, 'gatewayProvider', 'listGatewayBindings', team);
}
export async function openModel(row: Locator): Promise<void> {
  if (!(await row.locator('[data-testid="team-model-selector-provider-tabs"]').count()))
    await row.getByRole('button', { name: /provider,/i }).click();
}
async function chooseGetTok(
  page: Page,
  row: Locator,
  fixture: NativeFixture,
  team: string,
  member: string,
  onStage?: (stage: string) => void,
  groupId = fixture.groupId
): Promise<GatewayMemberBindingDto> {
  onStage?.('open-model-selector');
  const unresolved = row.getByRole('combobox', { name: 'Choose team provider', exact: true });
  if (await unresolved.count()) {
    await unresolved.click();
    assert(
      (await page.getByRole('option').first().textContent())?.includes('Agent Teams AI'),
      'GetTok must be first for an unresolved lead'
    );
    await page.getByRole('option', { name: 'Agent Teams AI', exact: true }).click();
  } else await openModel(row);
  onStage?.('verify-provider-tabs');
  const tabs = row.locator('[data-testid="team-model-selector-provider-tabs"]');
  assert(
    (await tabs.getByRole('tab').first().textContent())?.includes('Agent Teams AI'),
    'GetTok must be first in the existing provider list'
  );
  onStage?.('open-gettok-models');
  await row.locator('[data-testid="team-model-selector-provider-nav-gettok"]').click();
  const profileTabs = row.locator('[data-testid="gettok-profile-option"]');
  await poll('two native profile tabs visible', async () => (await profileTabs.count()) === 2);
  for (const profile of fixture.profiles) {
    const tab = row.locator(
      `[data-testid="gettok-profile-option"][data-group-id=${JSON.stringify(profile.groupId)}][data-subscription-id=${JSON.stringify(fixture.subscriptionId)}]`
    );
    assert(await tab.isVisible(), 'Both backend profiles must be visible in the model picker');
    assert.equal((await tab.textContent())?.trim(), profile.groupName);
  }
  const selectedProfile = row.locator(
    `[data-testid="gettok-profile-option"][data-group-id=${JSON.stringify(groupId)}][data-subscription-id=${JSON.stringify(fixture.subscriptionId)}]`
  );
  await poll('profile selection ready', async () => !(await selectedProfile.isDisabled()));
  await selectedProfile.click();
  const option = row.locator(
    `[data-testid="gettok-model-option"][data-model-id=${JSON.stringify(fixture.modelId)}][data-group-id=${JSON.stringify(groupId)}][data-subscription-id=${JSON.stringify(fixture.subscriptionId)}]`
  );
  onStage?.('wait-eligible-model');
  await poll('eligible native model enabled', async () => !(await option.isDisabled()));
  onStage?.('choose-model');
  await option.click();
  onStage?.('wait-managed-receipt');
  return poll(
    `managed ${member} receipt`,
    async () =>
      (await bindings(page, team)).find(
        (binding) =>
          binding.memberName === member &&
          binding.managed?.modelId === fixture.modelId &&
          binding.managed.groupId === groupId &&
          binding.managed.subscriptionId === fixture.subscriptionId
      ),
    POLL_TIMEOUT_MS,
    // An authored draft name reads only the local Gateway store; a saved Host team reads the Host.
    isHostTeamSelectionKey(team) ? HOST_READ_POLL_PAUSE_MS : 0
  );
}
/**
 * selectOrdinary switches one member to the ordinary local model through rendered controls.
 * Its stage callback localizes joined E2E failures without logging prompts, credentials or raw errors.
 */
/** Diagnostic only: the option's state and status text when it never became eligible. */
async function captureOrdinaryModelEvidence(
  desktop: DesktopFixture,
  model: Locator
): Promise<void> {
  try {
    await desktop.evidence('ordinary-model-ineligible.json', {
      ariaDisabled: await model.getAttribute('aria-disabled'),
      // The option's accessible name carries its status message (TeamModelSelector).
      ariaLabel: await model.getAttribute('aria-label'),
      text: (await model.innerText({ timeout: 2_000 })).slice(0, 300),
    });
    await desktop.page.screenshot({
      path: path.join(desktop.dirs.evidence, 'ordinary-model-ineligible.png'),
      fullPage: true,
    });
  } catch {
    /* Preserve the original failure. */
  }
}

async function selectOrdinary(
  desktop: DesktopFixture,
  row: Locator,
  fixture: NativeFixture,
  team: string,
  member: string,
  onStage?: (stage: string) => void
): Promise<NativeGatewayDetach> {
  const page = desktop.page;
  const previous = (await bindings(page, team)).find((binding) => binding.memberName === member);
  assert(
    previous?.managed?.kind === 'gettok',
    'The participant must have managed funding before switching'
  );
  const before = captureNativeGatewayReceipt(
    await readNativeGatewayStore(desktop.dirs['user-data']),
    previous
  );
  onStage?.('open-model-selector');
  await openModel(row);
  onStage?.('open-local-models');
  await row.locator('[data-testid="team-model-selector-provider-nav-local-models"]').click();
  const inspected = (await bindings(page, team)).find((binding) => binding.memberName === member);
  assert.equal(
    inspected?.gatewayUsageRef,
    previous.gatewayUsageRef,
    'Inspection must preserve funding'
  );
  assert.equal(inspected?.boundAt, previous.boundAt);
  onStage?.('activate-ordinary-provider');
  await row
    .locator('[data-testid="gettok-ordinary-provider-activation"]')
    .getByRole('button', { name: 'Use OpenCode', exact: true })
    .click({ timeout: 60_000 });
  onStage?.('verify-retained-receipt');
  const draftBindings = await poll('ordinary choice in the editor draft view', async () => {
    const current = await bindings(page, team);
    return current.some((binding) => binding.memberName === member) ? false : current;
  });
  const staged = assertNativeGatewayDetachRetained(
    await readNativeGatewayStore(desktop.dirs['user-data']),
    before,
    draftBindings
  );
  onStage?.('find-ordinary-model');
  const model = row.locator(
    `[data-testid="team-model-selector-model-option"][data-model-id=${JSON.stringify(`${ordinaryProvider}/${fixture.modelId}`)}]`
  );
  onStage?.('wait-ordinary-model');
  // The option renders before its provider catalog and availability checks settle, so it may be
  // disabled at first. It must become eligible within the same 60 s budget as its visibility.
  const modelDeadline = Date.now() + 60_000;
  await model.waitFor({ timeout: 60_000 });
  onStage?.('validate-ordinary-model');
  const eligible = await poll(
    'the ordinary fixture model becomes eligible',
    async () => (await model.getAttribute('aria-disabled')) === 'false',
    Math.max(1, modelDeadline - Date.now())
  ).catch(() => false);
  if (!eligible) {
    await captureOrdinaryModelEvidence(desktop, model);
    assert.fail('The ordinary fixture model must actually be eligible');
  }
  onStage?.('select-ordinary-model');
  await model.click();
  return { before, staged };
}

async function waitForSavedGatewayDetach(
  desktop: DesktopFixture,
  team: string,
  detach: NativeGatewayDetach
): Promise<void> {
  await poll(
    'Save commits the exact retained Gateway detach',
    async () => {
      const draftBindings = await bindings(desktop.page, team);
      return observeNativeGatewayDetachCommit(
        await readNativeGatewayStore(desktop.dirs['user-data']),
        detach,
        draftBindings
      );
    },
    10_000
  );
}

export async function prepareTeamThroughUi(
  desktop: DesktopFixture,
  fixture: NativeFixture,
  team: string,
  reportStage?: (stage: string) => void
): Promise<NativeHostTeam & { bindings: GatewayMemberBindingDto[]; saved: TeamCreateRequest }> {
  const page = desktop.page;
  reportStage?.('host-owner-ready');
  let last: BackendConnectionSnapshot | undefined;
  const before = await (async () => {
    try {
      return await poll<BackendConnectionSnapshot>(
        'default Host owner catalog is ready before creating a team',
        async () => {
          last = await invoke<BackendConnectionSnapshot>(page, 'agentBackend', 'getConnections');
          return last.state === 'ready' && (last.unavailableOwners?.length ?? 0) === 0
            ? last
            : false;
        },
        30_000
      );
    } finally {
      await desktop.evidence('host-owner-readiness.json', {
        state: last?.state ?? 'no-response',
        unavailableOwnerCount: last?.unavailableOwners?.length ?? null,
        bindingCount: last?.bindings.length ?? null,
      });
    }
  })();
  reportStage?.('wait-fixture-project-catalog');
  await waitForFixtureProject(desktop);
  reportStage?.('open-create-team');
  // View navigation only. Connection/model mutations use actual rendered controls.
  await withDeadline(
    'open Teams tab',
    () =>
      page.evaluate(
        `window.__agentTeamsDevStore.getState().openTeamsTab(${JSON.stringify(desktop.dirs.sandbox)})`
      ),
    30_000
  );
  await page
    .getByRole('button', { name: /^(Create Team|Continue creating)$/ })
    .first()
    .click();
  const create = page.locator('[data-testid="create-team-page"]');
  await poll(
    'initialized creation form',
    async () => (await create.locator('#team-name').inputValue()).length > 0
  );
  await create.locator('#team-name').fill(team);
  const sync = create.locator('#sync-models-with-lead');
  if ((await sync.count()) && (await sync.getAttribute('aria-checked')) !== 'true')
    await sync.click();
  reportStage?.('choose-lead');
  const lead = await chooseGetTok(
    page,
    create.locator('[data-role="lead-row"]'),
    fixture,
    team,
    'team-lead'
  );
  reportStage?.('configure-teammates');
  for (
    let attempt = 0;
    attempt < 20 && (await create.locator('[data-role="member-row"]').count()) > 3;
    attempt++
  )
    await create
      .locator('[data-role="member-row"]')
      .nth(3)
      .getByRole('button', { name: /^Remove / })
      .click();
  for (
    let attempt = 0;
    attempt < 3 && (await create.locator('[data-role="member-row"]').count()) < 3;
    attempt++
  )
    await create.getByRole('button', { name: 'Add member', exact: true }).click();
  assert.equal(
    await create.locator('[data-role="member-row"]').count(),
    3,
    'Fixture needs exactly three visible teammates'
  );
  const metered = create.locator('[data-role="member-row"]').nth(0);
  const ordinary = create.locator('[data-role="member-row"]').nth(1);
  const exhaustion = create.locator('[data-role="member-row"]').nth(2);
  await metered.getByRole('textbox').first().fill(managedMember);
  await ordinary.getByRole('textbox').first().fill(ordinaryMember);
  await exhaustion.getByRole('textbox').first().fill(exhaustionMember);
  await poll(
    'GetTok lead disables participant model synchronization',
    async () => (await sync.getAttribute('aria-checked')) === 'false' && (await sync.isDisabled())
  );
  assert.deepEqual(
    (await bindings(page, team)).map((binding) => binding.memberName),
    ['team-lead'],
    'GetTok lead must never allocate or copy teammate funding'
  );
  reportStage?.('choose-managed-teammate');
  const firstProfileReceipt = await chooseGetTok(page, metered, fixture, team, managedMember);
  const secondProfile = fixture.profiles[1];
  reportStage?.('browse-second-profile');
  await openModel(metered);
  await metered.locator('[data-testid="team-model-selector-provider-nav-gettok"]').click();
  const secondProfileTab = metered.locator(
    `[data-testid="gettok-profile-option"][data-group-id=${JSON.stringify(secondProfile.groupId)}][data-subscription-id=${JSON.stringify(fixture.subscriptionId)}]`
  );
  await poll('profile browsing ready', async () => !(await secondProfileTab.isDisabled()));
  await secondProfileTab.click();
  const browsedModel = metered.locator(
    `[data-testid="gettok-model-option"][data-model-id=${JSON.stringify(fixture.modelId)}][data-group-id=${JSON.stringify(secondProfile.groupId)}][data-subscription-id=${JSON.stringify(fixture.subscriptionId)}]`
  );
  await poll(
    'second profile filters the visible model',
    async () =>
      (await secondProfileTab.getAttribute('data-state')) === 'active' &&
      (await browsedModel.isVisible())
  );
  assert.deepEqual(
    (await bindings(page, team)).find((binding) => binding.memberName === managedMember),
    firstProfileReceipt,
    'Browsing a profile must preserve the exact participant receipt'
  );
  reportStage?.('refresh-browsed-profile');
  const beforeRefresh = await nativeSnapshot(page);
  await metered
    .getByRole('button', { name: 'Refresh Agent Teams AI subscription', exact: true })
    .click();
  await poll('fresh catalog and settled participant funding', async () => {
    const snapshot = await nativeSnapshot(page);
    return (
      snapshot.sequence > beforeRefresh.sequence &&
      snapshot.phase === 'connected' &&
      !snapshot.refreshing &&
      !snapshot.stale &&
      snapshot.status?.freshness === 'current' &&
      !(await secondProfileTab.isDisabled())
    );
  });
  assert.equal(await secondProfileTab.getAttribute('data-state'), 'active');
  assert(await browsedModel.isVisible(), 'Refresh must retain the browsed model group');
  assert.deepEqual(
    (await bindings(page, team)).find((binding) => binding.memberName === managedMember),
    firstProfileReceipt,
    'Catalog refresh must preserve browsing and the original paid receipt'
  );
  reportStage?.('choose-second-profile');
  const member = await chooseGetTok(
    page,
    metered,
    fixture,
    team,
    managedMember,
    undefined,
    secondProfile.groupId
  );
  assert.notEqual(member.gatewayUsageRef, firstProfileReceipt.gatewayUsageRef);
  assert.notEqual(member.managed!.keyId, firstProfileReceipt.managed!.keyId);
  await desktop.evidence('native-profile-selection.json', {
    modelId: fixture.modelId,
    subscriptionId: fixture.subscriptionId,
    profiles: fixture.profiles,
    originalGroupId: firstProfileReceipt.managed!.groupId,
    selectedGroupId: member.managed!.groupId,
    browsingAndRefreshRetainedReceipt: true,
    explicitModelChoiceChangedReceipt: true,
  });
  // Existing metered 3+2 requests use the second profile; the lead's 5 uses the first.
  // No extra inference or altered charge amounts are needed to exercise both paid routes.
  const exhaustionBinding = await chooseGetTok(page, exhaustion, fixture, team, exhaustionMember);
  assert.notEqual(
    member.managed!.keyId,
    lead.managed!.keyId,
    'Actual lead and teammate use separate native keys'
  );
  assert.notEqual(
    member.gatewayUsageRef,
    lead.gatewayUsageRef,
    'Each immutable fingerprint has a separate retained source'
  );
  assert.notEqual(exhaustionBinding.managed!.keyId, lead.managed!.keyId);
  assert.notEqual(exhaustionBinding.managed!.keyId, member.managed!.keyId);
  assert.notEqual(exhaustionBinding.gatewayUsageRef, lead.gatewayUsageRef);
  assert.notEqual(exhaustionBinding.gatewayUsageRef, member.gatewayUsageRef);
  reportStage?.('ordinary-teammate-managed-enrollment');
  await chooseGetTok(page, ordinary, fixture, team, ordinaryMember);
  const ordinaryDetach = await selectOrdinary(
    desktop,
    ordinary,
    fixture,
    team,
    ordinaryMember,
    (stage) => reportStage?.(`detach-ordinary-teammate-${stage}`)
  );
  reportStage?.('verify-staged-ordinary-teammate-bindings');
  const stagedBindings = await bindings(page, team);
  assert.deepEqual(
    stagedBindings.map((binding) => binding.memberName).sort(),
    ['team-lead', managedMember, exhaustionMember].sort(),
    'The editor draft must select ordinary funding without discarding the retained receipt'
  );
  const retainedBeforeSave = stagedBindings;
  assertNativeGatewayDetachRetained(
    await readNativeGatewayStore(desktop.dirs['user-data']),
    ordinaryDetach.before,
    stagedBindings,
    ordinaryDetach.staged.binding.draftOwner
  );
  await desktop.evidence('ui-distinct-managed-recipients.json', [
    ...stagedBindings,
    { ...ordinaryDetach.before.receipt, managedDraftChange: 'detach' },
  ]);
  await page.screenshot({
    path: path.join(desktop.dirs.evidence, 'ui-lead-member-ordinary.png'),
    fullPage: true,
  });
  const selection = await saveOnlyTeamThroughUi(desktop, team, before, reportStage);
  reportStage?.('read-saved-request');
  const saved = await invokeBounded<TeamCreateRequest | null>(
    page,
    'teams',
    'getSavedRequest',
    selection
  );
  const savedMember = saved?.members.find((item) => item.name === managedMember);
  const savedExhaustionMember = saved?.members.find((item) => item.name === exhaustionMember);
  reportStage?.('read-saved-bindings');
  const savedBindings = await bindings(page, selection);
  reportStage?.('wait-saved-detach-commit');
  await waitForSavedGatewayDetach(desktop, selection, ordinaryDetach);
  reportStage?.('verify-saved-funding');
  const savedFunding = retainedBeforeSave.map((expected) => {
    const actual = savedBindings.find((binding) => binding.memberName === expected.memberName);
    return {
      member: expected.memberName,
      present: Boolean(actual),
      sameSource: actual?.gatewayUsageRef === expected.gatewayUsageRef,
      sameKey: actual?.managed?.keyId === expected.managed?.keyId,
    };
  });
  await desktop.evidence('ui-saved-managed-recipients.json', {
    bindings: savedFunding,
    leadModelMatchesSelection: saved?.model === lead.managed?.modelId,
    leadModelMatchesRoute: saved?.model === lead.managedModelRoute,
    memberModelMatchesSelection: savedMember?.model === member.managed?.modelId,
    memberModelMatchesRoute: savedMember?.model === member.managedModelRoute,
    memberProviderMatchesSelection: savedMember?.providerId === member.managed?.runtimeId,
    exhaustionModelMatchesRoute:
      savedExhaustionMember?.model === exhaustionBinding.managedModelRoute,
    exhaustionRawModelMatchesFixture: exhaustionBinding.managed?.modelId === fixture.modelId,
    exhaustionProviderMatchesSelection:
      savedExhaustionMember?.providerId === exhaustionBinding.managed?.runtimeId,
  });
  assert.equal(savedBindings.length, retainedBeforeSave.length, 'Save commits the staged detach');
  assert(
    !savedBindings.some((binding) => binding.memberName === ordinaryMember),
    'The ordinary participant funding is detached only after the saved roster changes'
  );
  assert(
    savedFunding.every((binding) => binding.present && binding.sameSource && binding.sameKey),
    'Saving must preserve the exact lead and managed teammate funding sources'
  );
  assert(saved && saved.providerId === 'opencode', 'The actual saved lead engine is OpenCode');
  assert(
    saved.model === lead.managed?.modelId || saved.model === lead.managedModelRoute,
    'The saved lead model must still belong to the selected native binding'
  );
  assert.equal(savedMember?.providerId, 'opencode');
  assert.equal(savedExhaustionMember?.providerId, 'opencode');
  assert(
    exhaustionBinding.managedModelRoute,
    'The selected exhaustion member must have a managed route'
  );
  assert.equal(exhaustionBinding.managed?.modelId, fixture.modelId);
  assert.equal(
    savedExhaustionMember?.model,
    exhaustionBinding.managedModelRoute,
    'Saving the funded exhaustion member must preserve its exact selected native route'
  );
  // The picker persists the owner-issued managed route, not an unbound raw model.
  assert(member.managedModelRoute, 'The selected teammate must have a managed route');
  assert.equal(member.managed?.modelId, fixture.modelId);
  assert.equal(
    savedMember?.model,
    member.managedModelRoute,
    'Saved Host intent must retain this exact recipient route'
  );
  assert.equal(
    saved.members.find((item) => item.name === ordinaryMember)?.model,
    `${ordinaryProvider}/${fixture.modelId}`
  );
  await desktop.evidence('host-saved-team.json', {
    authoredName: team,
    selection,
    savedOnly: true,
  });
  return { authoredName: team, selection, bindings: savedBindings, saved };
}

/** Save the rendered Create form and discover its exact newly published Host owner. */
export async function saveOnlyTeamThroughUi(
  desktop: DesktopFixture,
  team: string,
  before: BackendConnectionSnapshot,
  reportStage?: (stage: string) => void
): Promise<string> {
  const page = desktop.page;
  const create = page.locator('[data-testid="create-team-page"]');
  reportStage?.('save-team');
  const launch = create.locator('#launch-team');
  if ((await launch.getAttribute('aria-checked')) === 'true') await launch.click();
  await create.getByRole('button', { name: 'Create', exact: true }).click();
  await create.waitFor({ state: 'hidden', timeout: 60_000 });
  reportStage?.('read-saved-owner');
  const selection = await poll(
    'saved team has its original Host owner',
    async () => {
      const catalog = await invoke<BackendConnectionSnapshot>(
        page,
        'agentBackend',
        'getConnections'
      );
      assert.equal(catalog.state, 'ready');
      assert.equal(catalog.unavailableOwners?.length ?? 0, 0);
      const added = catalog.bindings.filter(
        (candidate) =>
          !candidate.projectContext &&
          !before.bindings.some(
            (original) => original.handle.handleId === candidate.handle.handleId
          )
      );
      const matches: string[] = [];
      for (const candidate of added) {
        const result = await invoke<BackendOperationResult>(page, 'agentBackend', 'invoke', {
          handle: candidate.handle,
          commandId: randomUUID(),
          operation: 'team.snapshot',
          payload: {},
        });
        assert(
          result.ok && result.value && 'teamName' in result.value && 'members' in result.value
        );
        if (result.value.teamName !== team) continue;
        assert(
          'runtimeNeverLaunched' in result.value && result.value.runtimeNeverLaunched === true,
          'Saved-only creation must not allocate a native runtime'
        );
        matches.push(hostTeamSelectionKey(candidate.handle.handleId));
      }
      assert(
        matches.length <= 1,
        'Authored team identity must select exactly one original Host owner'
      );
      return matches[0];
    },
    POLL_TIMEOUT_MS,
    HOST_READ_POLL_PAUSE_MS
  );
  return selection;
}
/** The first launch must reopen the same saved-only Host owner, not create a new one. */
export async function assertColdSavedTeam(
  desktop: DesktopFixture,
  owner: NativeHostTeam & { bindings: GatewayMemberBindingDto[]; saved: TeamCreateRequest }
): Promise<void> {
  const page = desktop.page;
  const connection = await poll(
    'original saved-only Host owner after Desktop restart',
    async () => {
      const catalog = await invoke<BackendConnectionSnapshot>(
        page,
        'agentBackend',
        'getConnections'
      );
      if (catalog.state !== 'ready' || catalog.unavailableOwners?.length) return false;
      return catalog.bindings.find(
        (binding) =>
          !binding.projectContext &&
          hostTeamSelectionKey(binding.handle.handleId) === owner.selection
      );
    },
    POLL_TIMEOUT_MS,
    HOST_READ_POLL_PAUSE_MS
  );
  const snapshot = await invokeBounded<BackendOperationResult>(page, 'agentBackend', 'invoke', {
    handle: connection.handle,
    commandId: randomUUID(),
    operation: 'team.snapshot',
    payload: {},
  });
  assert(snapshot.ok && snapshot.value && 'teamName' in snapshot.value);
  assert.equal(snapshot.value.teamName, owner.authoredName);
  assert(
    'runtimeNeverLaunched' in snapshot.value && snapshot.value.runtimeNeverLaunched === true,
    'The reopened saved team must still have no runtime allocation'
  );
  const identity = (binding: GatewayMemberBindingDto) =>
    JSON.stringify([
      binding.memberName,
      binding.gatewayUsageRef,
      binding.boundAt,
      binding.managed?.keyId,
      binding.managed?.groupId,
      binding.managed?.subscriptionId,
      binding.managedModelRoute,
    ]);
  const restored = await bindings(page, owner.selection);
  assert.deepEqual(restored.map(identity).sort(), owner.bindings.map(identity).sort());
  const saved = await invokeBounded<TeamCreateRequest | null>(
    page,
    'teams',
    'getSavedRequest',
    owner.selection
  );
  assert(saved);
  assert.equal(saved.providerId, owner.saved.providerId);
  assert.equal(saved.model, owner.saved.model);
  const models = (request: TeamCreateRequest) =>
    request.members
      .map((member) => JSON.stringify([member.name, member.providerId, member.model]))
      .sort();
  assert.deepEqual(models(saved), models(owner.saved));
  const selected = restored.find((binding) => binding.memberName === managedMember)?.managed;
  assert(selected?.groupId && selected.subscriptionId, 'Saved profile identity must be complete');
  const catalog = await nativeSnapshot(page);
  const profiles = catalog.models
    .filter((model) => model.id === selected.modelId)
    .map(({ groupId, groupName, subscriptionId }) => ({ groupId, groupName, subscriptionId }));
  assert.equal(profiles.length, 2);
  assert.notDeepEqual(
    [profiles[0]!.groupId, profiles[0]!.subscriptionId],
    [selected.groupId, selected.subscriptionId],
    'Cold restoration must use a saved profile other than the reopened default'
  );
  const selectedProfile = profiles.find(
    (profile) =>
      profile.groupId === selected.groupId && profile.subscriptionId === selected.subscriptionId
  );
  assert(selectedProfile?.groupName);
  const { dialog, target } = await openSavedMemberEditor(desktop, owner.selection, managedMember);
  await openModel(target);
  await target.locator('[data-testid="team-model-selector-provider-nav-gettok"]').click();
  const activeTab = target.locator(
    `[data-testid="gettok-profile-option"][data-group-id=${JSON.stringify(selected.groupId)}][data-subscription-id=${JSON.stringify(selected.subscriptionId)}]`
  );
  const selectedModel = target.locator(
    `[data-testid="gettok-model-option"][data-model-id=${JSON.stringify(selected.modelId)}][data-group-id=${JSON.stringify(selected.groupId)}][data-subscription-id=${JSON.stringify(selected.subscriptionId)}]`
  );
  await poll(
    'cold reopen restores the selected profile and model',
    async () =>
      (await activeTab.getAttribute('data-state')) === 'active' &&
      !(await activeTab.isDisabled()) &&
      (await selectedModel.isVisible())
  );
  assert.equal((await activeTab.textContent())?.trim(), selectedProfile.groupName);
  assert.equal(await target.locator('[data-testid="gettok-profile-option"]').count(), 2);
  for (const profile of profiles) {
    assert(profile.groupName);
    assert(await target.getByRole('tab', { name: profile.groupName, exact: true }).isVisible());
  }
  await activeTab.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(desktop.dirs.evidence, 'native-profile-cold-reopen.png'),
    fullPage: true,
  });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(
    (await bindings(page, owner.selection)).map(identity).sort(),
    restored.map(identity).sort()
  );
  await desktop.evidence('host-saved-team-cold-reopen.json', {
    selection: owner.selection,
    runtimeNeverLaunched: true,
    exactFundingRetained: true,
    exactSavedModelsRetained: true,
    profiles,
    selectedProfile: { ...selectedProfile, modelId: selected.modelId },
    visibleProfileRestored: true,
    inspectionAndCancelRetainedReceipt: true,
  });
}

/** Materialize the saved draft once; later launches must not replay its one-time work. */
export async function launchOwnedTeam(
  desktop: DesktopFixture,
  team: string,
  mode: 'saved-draft' | 'existing-team',
  qualification: 'gettok' | 'ordinary-claude' = 'gettok',
  reportStage: (stage: string) => void = (name) =>
    console.error(`[launch-stage ${new Date().toISOString()}] ${name}`)
): Promise<string> {
  const page = desktop.page;
  parseHostTeamSelectionKey(team);
  assert(mode === 'saved-draft' || mode === 'existing-team');
  const selectedBindings = await bindings(page, team);
  const lead = selectedBindings.find((binding) => binding.memberName === 'team-lead');
  const saved = await invokeBounded<TeamCreateRequest | null>(
    page,
    'teams',
    'getSavedRequest',
    team
  );
  const receipt =
    qualification === 'ordinary-claude'
      ? 'live-membership-runtime-launch.json'
      : mode === 'saved-draft'
        ? 'runtime-first-launch.json'
        : 'runtime-relaunch.json';
  await desktop.evidence(receipt, {
    mode,
    stage: 'request',
    leadBindingPresent: Boolean(lead?.managed),
    leadModelMatchesSelection: Boolean(saved?.model && saved.model === lead?.managed?.modelId),
    leadModelMatchesRoute: Boolean(saved?.model && saved.model === lead?.managedModelRoute),
  });
  if (qualification === 'gettok')
    assert(
      lead?.managed && lead.managedModelRoute,
      'The saved native lead must retain its binding'
    );
  else {
    assert.equal(saved?.providerId, 'anthropic');
    assert.equal(selectedBindings.length, 0, 'The live roster starts with ordinary participants');
  }
  assert(saved && !saved.prompt?.trim(), 'The synthetic team must have no saved work to replay');
  reportStage('read-previous-runtime');
  const previous = await invokeBounded<TeamAgentRuntimeSnapshot>(
    page,
    'teams',
    'getTeamAgentRuntime',
    team
  );
  reportStage('open-team-tab');
  await withDeadline(
    'open team tab before launch',
    () =>
      page.evaluate(
        `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(team)},${JSON.stringify(desktop.dirs.sandbox)})`
      ),
    30_000
  );
  reportStage('open-launch-dialog');
  await page.getByRole('button', { name: 'Launch', exact: true }).first().click();
  reportStage('wait-launch-dialog');
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ timeout: 60_000 });
  // A team that already has its project execution context (the launch after a Desktop restart
  // or after a stop) opens this dialog in relaunch mode, see useStoppedTeamLaunchDialog.
  const submit = dialog.getByRole('button', { name: /^(Launch team|Relaunch team)$/ });
  reportStage('prepare-launch-roster');
  // The Host checks the participants' models one after another, each within one Launch check budget.
  const prepareTimeoutMs = (1 + saved.members.length) * LAUNCH_CAPTURE_BUDGET_MS + 60_000;
  let failureSince: number | null = null;
  let dialogFailure: ReturnType<typeof launchDialogError> = null;
  await poll(
    'original Host Launch dialog prepares its saved roster',
    async () => {
      const experimental = dialog.locator('#launch-experimental-local-model');
      if (
        (await experimental.count()) &&
        (await experimental.getAttribute('aria-checked')) !== 'true'
      )
        await experimental.click();
      const ui = await readLaunchDialog(page);
      const failure = launchDialogError(ui);
      // Provider status refreshes (for example a stale model catalog) show an error notice that
      // clears by itself. Only a notice that stays for a whole minute is final for this preparation.
      if (failure) {
        failureSince ??= Date.now();
        if (Date.now() - failureSince < LAUNCH_DIALOG_FAILURE_GRACE_MS) return false;
        dialogFailure = failure;
        throw new Error(
          `The Launch dialog reported a failure before launch (${failure}${ui.reason ? `: ${ui.reason}` : ''}).`
        );
      }
      failureSince = null;
      // While any model check runs, an enabled submit only queues the click behind the checks.
      if (launchDialogChecking(ui)) return false;
      // The submit button is replaced by 'Skip preflight and launch' while the model checks run.
      if ((await submit.count()) === 0) return false;
      return !(await submit.isDisabled({ timeout: 2_000 }).catch(() => true));
    },
    prepareTimeoutMs
  ).catch(async (error: unknown) => {
    // Diagnostic only: closed dialog facts when the roster never prepares.
    await captureLaunchDialogEvidence(
      desktop,
      dialogFailure ? 'launch-dialog-prepare-error.json' : 'launch-dialog-prepare-timeout.json',
      {
        prepareTimeoutMs,
        submitDisabled: await submit.isDisabled({ timeout: 2_000 }).catch(() => 'unknown'),
      }
    );
    throw error;
  });
  // The owned project context and every funded participant, for a new run or a continued one.
  // A continued launch keeps its run; every participant must then run a new restored generation.
  const verifyOwnedRuntime = async (
    runId: string,
    stoppedGenerations: Record<string, string | undefined> = {}
  ): Promise<string> => {
    const newGeneration = (name: string, generation: string | undefined) =>
      Boolean(generation) && generation !== stoppedGenerations[name];
    reportStage('wait-project-context');
    const context = await poll('owned project execution context', async () => {
      const view = await invoke<TeamProjectContextView>(
        page,
        'teams',
        'getProjectContextView',
        team,
        desktop.dirs.sandbox
      );
      assert.equal(view.mode, 'per_project', 'The actual default project history mode is required');
      return view.state === 'ready' ? view : false;
    });
    assert.notEqual(context.executionTeamName, team);
    assert.equal(
      parseHostTeamRunId(runId).handleId,
      parseHostTeamSelectionKey(context.executionTeamName)
    );
    const currentBindings = await bindings(page, team);
    const sameLeadSource =
      currentBindings.find((binding) => binding.memberName === 'team-lead')?.gatewayUsageRef ===
      lead?.gatewayUsageRef;
    assert.deepEqual(
      currentBindings.map((binding) => [binding.memberName, binding.gatewayUsageRef]).sort(),
      selectedBindings.map((binding) => [binding.memberName, binding.gatewayUsageRef]).sort(),
      'Preparing the project copy must preserve every logical participant funding source'
    );
    // Saved models are authored intent. The public live snapshot observes the
    // qualified route and generation prepared by the actual Host owner.
    reportStage('verify-runtime-observations');
    const runtime = await poll(
      'qualified funded runtime observations',
      async () => {
        const snapshot = await invoke<TeamAgentRuntimeSnapshot>(
          page,
          'teams',
          'getTeamAgentRuntime',
          context.executionTeamName
        );
        await desktop.evidence('actual-team-runtime.json', snapshot);
        return snapshot.teamName === context.executionTeamName &&
          snapshot.runId === runId &&
          (qualification === 'ordinary-claude'
            ? ['team-lead', ...saved.members.map((member) => member.name)].every((name) => {
                const member = snapshot.members[name];
                return (
                  member?.providerId === 'anthropic' &&
                  member.alive &&
                  newGeneration(name, member.runtimeGeneration)
                );
              })
            : currentBindings.every((binding) => {
                const member = snapshot.members[binding.memberName];
                return (
                  member?.providerId === 'opencode' &&
                  member.runtimeModel === binding.managedModelRoute &&
                  member.alive === true &&
                  newGeneration(binding.memberName, member.runtimeGeneration)
                );
              }))
          ? snapshot
          : false;
      },
      POLL_TIMEOUT_MS,
      HOST_RUNTIME_POLL_PAUSE_MS
    );
    await desktop.evidence('runtime-project-context.json', {
      mode,
      state: context.state,
      contextMode: context.mode,
      distinctExecutionTeam: context.executionTeamName !== team,
      sameRun: runtime.runId === runId,
      continued: Object.keys(stoppedGenerations).length > 0,
      leadModelMatchesRoute: runtime.members['team-lead']?.runtimeModel === lead?.managedModelRoute,
      sameLeadSource,
    });
    return context.executionTeamName;
  };
  // Launch of a stopped Host team continues each participant's latest saved checkpoint when the
  // owner has one; otherwise it is an ordinary launch with a new run.
  // Read after any preparation click above: only the settled plan decides the launch path.
  const plan = await dialog.getAttribute('data-host-launch-plan');
  const stoppedGenerations: Record<string, string | undefined> = {};
  let stoppedRunId = '';
  if (plan === 'resume') {
    // A continued launch needs the stopped run and generations it continues from; without them
    // the new-generation and same-run checks below would prove nothing.
    const view = await invoke<TeamProjectContextView>(
      page,
      'teams',
      'getProjectContextView',
      team,
      desktop.dirs.sandbox
    );
    assert.equal(view.state, 'ready', 'A continued launch requires its existing project history');
    const stopped = await invoke<TeamAgentRuntimeSnapshot>(
      page,
      'teams',
      'getTeamAgentRuntime',
      view.executionTeamName
    );
    assert(isHostTeamRunId(stopped.runId), 'A continued launch requires the stopped Host run');
    stoppedRunId = stopped.runId;
    for (const [name, member] of Object.entries(stopped.members))
      stoppedGenerations[name] = member.runtimeGeneration;
    assert(
      Object.values(stoppedGenerations).some(Boolean),
      'A continued launch requires the stopped runtime generations'
    );
  }
  // The existing dialog supplies the roster command, project owner and model
  // preparation. This harness never manufactures a second launch authority.
  await desktop.evidence(receipt, { mode, stage: 'launch-plan', plan });
  reportStage('submit-launch');
  await submit.click();
  if (plan === 'resume') {
    reportStage('wait-continued-runtime');
    // Later clicks only query the admitted map; the dialog closes once every member is ready.
    await poll(
      'Launch continues the latest saved team state',
      async () => {
        if ((await dialog.count()) === 0) return true;
        if (
          (await dialog.getAttribute('data-host-launch-admitted')) === 'true' &&
          !(await submit.isDisabled({ timeout: 2_000 }).catch(() => true))
        )
          await submit.click();
        return false;
      },
      240_000,
      HOST_READ_POLL_PAUSE_MS
    );
    return await verifyOwnedRuntime(stoppedRunId, stoppedGenerations);
  }
  reportStage('wait-launch-acceptance');
  const runId = await poll('original UI accepted the Host launch', async () => {
    const value = await page.evaluate<unknown>(
      `window.__agentTeamsDevStore.getState().currentProvisioningRunIdByTeam[${JSON.stringify(team)}]`
    );
    return isHostTeamRunId(value) && value !== previous.runId ? value : false;
  }).catch(async (error: unknown) => {
    await captureNativeLaunchAcceptanceFailure(desktop, team, previous.runId).catch(
      () => undefined
    );
    throw error;
  });
  const launched = { runId };
  let readinessReadObservation: NativeReadinessObservation | undefined;
  try {
    reportStage('wait-native-readiness');
    // Keep the original joined qualification deadline, independently of Host's member allowance.
    const readinessDeadline = Date.now() + 240_000;
    const readinessObserver = createNativeReadinessObserver();
    let observingReadiness = true;
    const withinReadiness = () => observingReadiness && Date.now() < readinessDeadline;
    let latestProgress: Record<string, unknown> | undefined;
    const readOwnedProgress = async (phase: NativeReadinessPhase) => {
      if (!withinReadiness()) return undefined;
      // Pending UI publications do not add a competing Host status reader.
      const finished = readinessObserver.begin(phase);
      let observed: {
        currentProvisioningRunId: string | null;
        currentRuntimeRunId: string | null;
        progress:
          | (TeamProvisioningProgress & {
              launchDiagnosticObservation: {
                diagnosticOnly: true;
                state: 'absent' | 'invalid' | 'observed';
                count: number | null;
                truncated: boolean;
                rows: Array<
                  Record<
                    'memberName' | 'code' | 'severity' | 'observedAt' | 'reason',
                    string | null
                  >
                >;
              };
            })
          | null;
      };
      try {
        observed = await page.evaluate<typeof observed>(`(() => {
        const state = window.__agentTeamsDevStore.getState();
        const progress = state.provisioningRuns[${JSON.stringify(launched.runId)}];
        const allowed = (value, values) => typeof value === 'string' && values.includes(value) ? value : null;
        const input = progress?.launchDiagnostics;
        const diagnostic = {
          diagnosticOnly: true,
          state: input === undefined ? 'absent' : Array.isArray(input) ? 'observed' : 'invalid',
          count: Array.isArray(input) ? input.length : null,
          truncated: Array.isArray(input) && input.length > 16,
          rows: Array.isArray(input) ? input.slice(0, 16).map(value => {
            const row = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
            const stamp = typeof row.observedAt === 'string' && row.observedAt.length <= 32 && Number.isFinite(Date.parse(row.observedAt))
              ? new Date(row.observedAt).toISOString() : null;
            return {
              memberName: allowed(row.memberName, ['team-lead', 'metered', 'ordinary', 'exhaustion', 'saved-added', 'live-peer', 'live-managed']),
              code: allowed(row.code, ['runtime_not_found', 'bootstrap_confirmed', 'permission_pending', 'bootstrap_stalled', 'spawn_accepted']),
              severity: allowed(row.severity, ['info', 'warning', 'error']),
              observedAt: stamp === row.observedAt ? stamp : null,
              reason: allowed(row.label, [
                'runtime-unconfigured', 'preparing', 'preparation-unsettled', 'no-allocation', 'observation-unavailable',
                'opening', 'custody-unresolved', 'explicit-stop', 'stopped', 'binding-mismatch', 'retained-interaction-unavailable',
                'interaction-expired', 'human-decision', 'context-applied', 'bootstrap-timeout', 'dependency-unavailable',
                'context-unconfirmed', 'preparation-unavailable', 'launch-policy', 'not-started'
              ])
            };
          }) : []
        };
        return {
          currentProvisioningRunId: state.currentProvisioningRunIdByTeam[${JSON.stringify(team)}] ?? null,
          currentRuntimeRunId: state.currentRuntimeRunIdByTeam[${JSON.stringify(team)}] ?? null,
          progress: progress ? {
            runId: progress.runId, teamName: progress.teamName, state: progress.state,
            configReady: progress.configReady, startedAt: progress.startedAt,
            updatedAt: progress.updatedAt, error: progress.error, message: progress.message,
            launchDiagnosticObservation: diagnostic
          } : null
        };
      })()`);
      } catch (error) {
        finished('rejected');
        throw error;
      }
      finished('returned');
      if (!withinReadiness()) return undefined;
      for (const current of [observed.currentProvisioningRunId, observed.currentRuntimeRunId])
        if (current !== null && !current.startsWith('pending:'))
          assert.equal(current, launched.runId, 'The accepted Host launch ownership changed');
      if (
        observed.currentProvisioningRunId !== launched.runId ||
        observed.currentRuntimeRunId !== launched.runId ||
        !observed.progress
      )
        return undefined;
      const progress = observed.progress;
      assert.equal(progress.runId, launched.runId, 'The published Host run must match');
      assert.equal(progress.teamName, team, 'The published logical team must match');
      latestProgress = { source: 'published-ui', ...progress };
      assert(
        !['failed', 'cancelled', 'disconnected'].includes(progress.state),
        `Runtime ${progress.state}: ${progress.error ?? progress.message ?? ''}`
      );
      if (progress.state === 'ready')
        assert.equal(progress.configReady, true, 'The published Host configuration must be ready');
      return progress;
    };
    try {
      await poll(
        'actual native team readiness',
        async () => {
          const progress = await readOwnedProgress('ui-progress-read');
          if (progress?.state !== 'ready' || !withinReadiness()) return false;
          // Terminal UI publications stop the ordinary poller. Check the exact run through
          // the existing Host-backed status API before relying on the retained ready value.
          let fresh: TeamProvisioningProgress;
          const finished = readinessObserver.begin('fresh-host-status');
          try {
            fresh = await invoke<TeamProvisioningProgress>(
              page,
              'teams',
              'getProvisioningStatus',
              launched.runId
            );
            finished('returned');
          } catch (error) {
            finished('rejected');
            // A competing newer read may supersede this observation; it is not readiness.
            if (error instanceof Error && error.message.includes('Stale Host launch read')) {
              readinessObserver.noteStaleStatus();
              return false;
            }
            throw error;
          }
          if (!withinReadiness()) return false;
          assert.equal(fresh.runId, launched.runId, 'The fresh Host run must match');
          assert.equal(fresh.teamName, team, 'The fresh logical team must match');
          assert(
            !['failed', 'cancelled', 'disconnected'].includes(fresh.state),
            `Fresh Host runtime ${fresh.state}`
          );
          if (fresh.state !== 'ready') return false;
          assert.equal(fresh.configReady, true, 'The fresh Host configuration must be ready');
          // The selected UI owner must still match after the awaited Host observation.
          const closing = await readOwnedProgress('closing-ui-progress');
          if (closing?.state !== 'ready' || !withinReadiness()) return false;
          latestProgress = {
            source: 'published-ui',
            ...closing,
            freshHostReadiness: {
              runId: fresh.runId,
              teamName: fresh.teamName,
              state: fresh.state,
              configReady: fresh.configReady,
            },
          };
          return true;
        },
        Math.max(1, readinessDeadline - Date.now()),
        HOST_READ_POLL_PAUSE_MS
      );
    } finally {
      observingReadiness = false;
      readinessReadObservation = readinessObserver.stop();
      // Passive evidence is published only after the readiness decision (including failure).
      // It may neither consume the readiness deadline nor indefinitely hold teardown.
      if (latestProgress) {
        const evidence = { ...latestProgress, readinessReadObservation };
        await retainDiagnosticEvidence(desktop, 'runtime-progress.json', () => evidence);
      }
    }
    // UI progress can expose the runId while launch.start still holds the roster configuration fence.
    // Read the unchanged saved intent and funding source after the exact run is actually ready.
    reportStage('verify-ready-launch-configuration');
    const prepared = await withDeadline('ready launch saved request', () =>
      invoke<TeamCreateRequest | null>(page, 'teams', 'getSavedRequest', team)
    );
    const preparedLead = (
      await withDeadline('ready launch gateway bindings', () => bindings(page, team))
    ).find((binding) => binding.memberName === 'team-lead');
    await desktop.evidence(receipt, {
      mode,
      stage: 'ready-configuration',
      leadBindingPresent: Boolean(preparedLead?.managed),
      sameLeadSource: preparedLead?.gatewayUsageRef === lead?.gatewayUsageRef,
      leadModelMatchesSelection: prepared?.model === lead?.managed?.modelId,
      leadModelMatchesRoute: prepared?.model === lead?.managedModelRoute,
    });
    assert(prepared, 'The saved launch intent must remain available after readiness');
    assert.equal(prepared.model, saved.model, 'The saved lead model must remain unchanged');
    assert.equal(preparedLead?.gatewayUsageRef, lead?.gatewayUsageRef);
    return await verifyOwnedRuntime(launched.runId);
  } catch (error) {
    await captureNativeLaunchDiagnostics(
      desktop,
      team,
      launched.runId,
      undefined,
      readinessReadObservation
    ).catch(() => undefined);
    throw error;
  }
}
/** Read only finite UI facts; private field-error text never crosses CDP. */
export function observeNativeAddDialog(root: Document = document) {
  const unknown = {
    visible: 'unknown' as boolean | 'unknown',
    submitDisabled: 'unknown' as boolean | 'unknown',
    cancelDisabled: 'unknown' as boolean | 'unknown',
    spinner: 'unknown' as boolean | 'unknown',
    fieldError: 'unknown',
    backendCode: 'unknown',
    backendOutcome: 'unknown',
  };
  const candidates = root.querySelectorAll('[role="dialog"]');
  if (candidates.length > 8) return unknown;
  const dialogs = Array.from(candidates).filter(
    (entry) =>
      root.getElementById(entry.getAttribute('aria-labelledby') ?? '')?.textContent?.trim() ===
      'Add Members'
  );
  if (dialogs.length !== 1) return { ...unknown, visible: dialogs.length ? 'unknown' : false };
  const dialog = dialogs[0]!;
  const submits = dialog.querySelectorAll('[data-testid="add-members-submit"]');
  const buttons = dialog.querySelectorAll('button');
  const cancels =
    buttons.length > 256
      ? []
      : Array.from(buttons).filter((entry) => entry.textContent?.trim() === 'Cancel');
  const disabled = (entries: ArrayLike<Element>) =>
    entries.length === 1
      ? entries[0]!.hasAttribute('disabled') || entries[0]!.getAttribute('aria-disabled') === 'true'
      : 'unknown';
  const fields = dialog.querySelectorAll('p[style*="--field-error-text"]');
  // BackendOperationResult's roster refusal code and outcome, exposed by the dialog as data
  // attributes (the visible text is translated and never carries the raw code).
  const markers = dialog.querySelectorAll('[data-host-code]');
  const marker = markers.length === 1 ? markers[0]! : undefined;
  const code = marker?.getAttribute('data-host-code') ?? '';
  const outcome = marker?.getAttribute('data-host-outcome') ?? '';
  const refusal =
    fields.length === 1 &&
    /^(invalid|conflict|forbidden|hold|busy|unavailable|budget-blocked|shutting-down)$/.test(
      code
    ) &&
    /^(not-dispatched|rejected|unknown)$/.test(outcome)
      ? { code, outcome }
      : null;
  return {
    visible:
      dialog.getClientRects().length > 0 &&
      dialog.ownerDocument.defaultView?.getComputedStyle(dialog).visibility !== 'hidden',
    submitDisabled: disabled(submits),
    cancelDisabled: disabled(cancels),
    spinner:
      submits.length === 1 ? Boolean(submits[0]!.querySelector('svg.animate-spin')) : 'unknown',
    fieldError: fields.length === 0 ? 'none' : refusal ? 'backend' : 'unknown',
    backendCode: refusal?.code ?? 'unknown',
    backendOutcome: refusal?.outcome ?? 'unknown',
  };
}

export async function waitForNativeAddDialogResult(
  read: () => Promise<ReturnType<typeof observeNativeAddDialog>>,
  cleanBeforeSubmit: boolean,
  // Follows the 170 s live roster budget of the Host.
  timeout = 200_000
): Promise<void> {
  await poll(
    'original native Add dialog result',
    async () => {
      const state = await read();
      if (state.visible === false) return true;
      if (
        cleanBeforeSubmit &&
        state.visible === true &&
        state.spinner === false &&
        state.submitDisabled === false &&
        state.cancelDisabled === false &&
        state.fieldError === 'backend' &&
        state.backendOutcome === 'rejected' &&
        /^(invalid|conflict|forbidden|hold|busy|unavailable|budget-blocked|shutting-down)$/.test(
          state.backendCode
        )
      )
        throw new Error(`Native Add refused: ${state.backendCode} (rejected)`);
      return false;
    },
    timeout
  );
}

/** Preserve the finite UI refusal even when the optional original-owner read is unavailable. */
export async function captureNativeAddFailure(
  desktop: DesktopFixture,
  action: 'cancel' | 'submit',
  state: ReturnType<typeof observeNativeAddDialog> | undefined,
  baseline?: NativeAddIntentBaseline,
  timeout = 2_000
): Promise<void> {
  let observing = true;
  try {
    await withDeadline(
      'observe failed native Add dialog',
      async () => {
        const observed = state ?? (await desktop.page.evaluate(observeNativeAddDialog));
        if (!observing) return;
        const failure = {
          diagnosticOnly: true,
          action,
          state: observed,
          stateSource: 'last-observed',
          originalIntent: { intent: 'unavailable' } as Record<string, unknown>,
        };
        await desktop.evidence('managed-add-dialog-failure.json', failure);
        if (!baseline || !observing) return;
        const catalog = await invokeBounded<BackendConnectionSnapshot>(
          desktop.page,
          'agentBackend',
          'getConnections'
        );
        if (!observing) return;
        const intent = await observeNativeAddIntent(baseline, catalog);
        if (observing)
          await desktop.evidence('managed-add-dialog-failure.json', {
            ...failure,
            originalIntent: intent,
          });
      },
      timeout
    );
  } catch {
    // Observation failure cannot replace the original rejected UI operation.
  } finally {
    observing = false;
  }
}

/** Use the existing rendered add dialog; canceled enrollment must remain a draft. */
export async function addManagedMemberThroughUi(
  desktop: DesktopFixture,
  fixture: NativeFixture,
  team: string,
  member: string,
  cancel = false,
  onStage?: (stage: string) => void,
  owner?: NativeAddOwner
): Promise<GatewayMemberBindingDto> {
  const page = desktop.page;
  onStage?.('open-team-tab');
  await withDeadline(
    'open team tab before add member',
    () =>
      page.evaluate(
        `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(team)},${JSON.stringify(desktop.dirs.sandbox)})`
      ),
    30_000
  );
  onStage?.('open-add-dialog');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Members', exact: true });
  const row = dialog.locator('[data-role="member-row"]').first();
  onStage?.('fill-member-name');
  await row.getByRole('textbox').first().fill(member);
  const receipt = await chooseGetTok(page, row, fixture, team, member, onStage);
  let baseline: NativeAddIntentBaseline | undefined;
  let state: ReturnType<typeof observeNativeAddDialog> | undefined;
  const observe = async () => (state = await page.evaluate(observeNativeAddDialog));
  let cleanBeforeSubmit = false;
  let preparing = true;
  try {
    await withDeadline(
      'capture original native Add intent baseline',
      async () => {
        const before = await page.evaluate(observeNativeAddDialog);
        if (!preparing) return;
        state = before;
        cleanBeforeSubmit = before.visible === true && before.fieldError === 'none';
        if (!owner || cancel || !preparing) return;
        assert.equal(owner.selection, team);
        const catalog = await invokeBounded<BackendConnectionSnapshot>(
          page,
          'agentBackend',
          'getConnections'
        );
        if (!preparing) return;
        const captured = await captureNativeAddIntentBaseline(
          desktop.dirs['user-data'],
          owner,
          receipt,
          catalog
        );
        if (preparing) baseline = captured;
        else captured.database.close();
      },
      2_000
    );
  } catch {
    /* Missing or unavailable observations never become an empty baseline. */
  } finally {
    preparing = false;
  }
  try {
    onStage?.(cancel ? 'click-cancel' : 'click-add');
    await (
      cancel
        ? dialog.getByRole('button', { name: 'Cancel', exact: true })
        : dialog.locator('[data-testid="add-members-submit"]')
    ).click();
    onStage?.('wait-dialog-close');
    if (cancel) await dialog.waitFor({ state: 'hidden', timeout: 200_000 });
    else await waitForNativeAddDialogResult(observe, cleanBeforeSubmit);
  } catch (error) {
    await captureNativeAddFailure(desktop, cancel ? 'cancel' : 'submit', state, baseline);
    throw error;
  } finally {
    try {
      baseline?.database.close();
    } catch {
      /* Preserve the original UI result. */
    }
  }
  return receipt;
}

async function openSavedTeamEditor(
  desktop: DesktopFixture,
  team: string,
  onStage?: (stage: string) => void
): Promise<Locator> {
  const page = desktop.page;
  onStage?.('wait-fixture-project-catalog');
  await waitForFixtureProject(desktop);
  onStage?.('open-team-tab');
  await withDeadline(
    'open team tab before edit member',
    () =>
      page.evaluate(
        `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(team)},${JSON.stringify(desktop.dirs.sandbox)})`
      ),
    30_000
  );
  const editor = page.getByRole('button', { name: 'Edit team', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Edit Team', exact: true });
  try {
    onStage?.('open-saved-editor');
    await editor.click();
    onStage?.('wait-saved-editor-roster');
    await dialog.locator('[data-role="member-row"]').first().waitFor({ timeout: 60_000 });
    return dialog;
  } catch (error) {
    // The cold openTeamTab action returns void and may decline navigation.
    // Observe only fixed facts, without retrying navigation or recording UI text.
    const [navigation, ownerContext, actionCount] = await Promise.all([
      withDeadline(
        'saved editor navigation evidence',
        () =>
          page.evaluate(
            `(() => {
              const s = window.__agentTeamsDevStore.getState();
              const team = ${JSON.stringify(team)};
              const project = ${JSON.stringify(desktop.dirs.sandbox)};
              const pane = s.paneLayout.panes.find(p => p.id === s.paneLayout.focusedPaneId);
              const tab = pane?.tabs.find(t => t.id === pane.activeTabId);
              const summary = s.teamByName[team];
              return {
                focusedTeam: tab?.type === 'team' && tab.teamName === team,
                summaryPresent: Boolean(summary),
                savedProjectMatches: summary?.projectPath === project,
                perProject: summary?.projectContextMode === 'per_project',
                localContext: s.activeContextId === 'local',
                contextSwitching: Boolean(s.isContextSwitching),
                teamsLoading: Boolean(s.teamsLoading),
                teamsError: Boolean(s.teamsError),
                catalogLoading: Boolean(s.repositoryGroupsLoading),
                catalogInitialized: Boolean(s.repositoryGroupsInitialized),
                catalogError: Boolean(s.repositoryGroupsError),
                fixtureProjectListed:
                  s.projects.some(p => p.path === project) ||
                  s.repositoryGroups.some(g => g.worktrees.some(w => w.path === project))
              };
            })()`
          ),
        5_000
      ).catch(() => null),
      withDeadline(
        'saved editor owner context evidence',
        async () => {
          const view = await invoke<TeamProjectContextView>(
            page,
            'teams',
            'getProjectContextView',
            team,
            desktop.dirs.sandbox
          );
          return {
            mode: view.mode === 'per_project' ? 'per_project' : 'shared',
            state: ['empty', 'needs_project', 'pending', 'ready', 'redirect'].includes(view.state)
              ? view.state
              : 'unknown',
          };
        },
        5_000
      ).catch(() => null),
      withDeadline('saved editor action evidence', () => editor.count(), 5_000).catch(() => null),
    ]);
    await desktop
      .evidence('saved-editor-navigation-failure.json', { navigation, ownerContext, actionCount })
      .catch(() => undefined);
    throw error;
  }
}

/** A saved-only per-project team edits its logical definition, not a live roster. */
export async function addSavedManagedMemberThroughUi(
  desktop: DesktopFixture,
  fixture: NativeFixture,
  team: string,
  member: string,
  cancel = false,
  onStage?: (stage: string) => void
): Promise<GatewayMemberBindingDto> {
  const dialog = await openSavedTeamEditor(desktop, team, onStage);
  const rows = dialog.locator('[data-role="member-row"]');
  const previousCount = await rows.count();
  onStage?.('add-member-row');
  await dialog.getByRole('button', { name: 'Add member', exact: true }).click();
  const row = rows.nth(previousCount);
  onStage?.('fill-member-name');
  await row.getByRole('textbox').first().fill(member);
  assert.equal(await rows.count(), previousCount + 1, 'Edit adds exactly one draft row');
  const receipt = await chooseGetTok(desktop.page, row, fixture, team, member, onStage);
  onStage?.(cancel ? 'click-cancel' : 'click-save');
  await dialog.getByRole('button', { name: cancel ? 'Cancel' : 'Save', exact: true }).click();
  onStage?.('wait-dialog-close');
  await dialog.waitFor({ state: 'hidden', timeout: 200_000 });
  return receipt;
}

async function openSavedMemberEditor(
  desktop: DesktopFixture,
  team: string,
  member: string
): Promise<{ dialog: Locator; target: Locator }> {
  const dialog = await openSavedTeamEditor(desktop, team);
  const rows = dialog.locator('[data-role="member-row"]');
  for (let index = 0; index < (await rows.count()); index++) {
    const row = rows.nth(index);
    const name = row.getByRole('textbox').first();
    if ((await name.count()) && (await name.inputValue()) === member)
      return { dialog, target: row };
  }
  throw new Error('The saved participant is not available in the original editor');
}

export async function removeManagedMemberThroughUi(
  desktop: DesktopFixture,
  team: string,
  member: string
): Promise<void> {
  const page = desktop.page;
  await withDeadline(
    'open team tab before remove member',
    () =>
      page.evaluate(
        `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(team)},${JSON.stringify(desktop.dirs.sandbox)})`
      ),
    30_000
  );
  await page
    .locator('div[role="button"]')
    .filter({ has: page.getByText(member, { exact: true }) })
    .click({ timeout: 60_000 });
  const detail = page.getByRole('dialog').filter({
    has: page.getByRole('button', { name: 'Remove', exact: true }),
  });
  await detail.getByRole('button', { name: 'Remove', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Remove member', exact: true });
  await confirm.getByRole('button', { name: 'Remove', exact: true }).click();
  await confirm.waitFor({ state: 'hidden', timeout: 200_000 });
}

/**
 * detachPaidMemberThroughUi removes one member's managed binding through the saved team editor.
 * Its stage callback identifies the exact UI boundary while the other participant's funding remains unchanged.
 */
export async function detachPaidMemberThroughUi(
  desktop: DesktopFixture,
  fixture: NativeFixture,
  team: string,
  onStage?: (stage: string) => void
): Promise<void> {
  const page = desktop.page;
  onStage?.('cancel-saved-edit');
  const canceled = await openSavedMemberEditor(desktop, team, managedMember);
  const canceledDetach = await selectOrdinary(
    desktop,
    canceled.target,
    fixture,
    team,
    managedMember
  );
  assertNativeGatewayDetachRetained(
    await readNativeGatewayStore(desktop.dirs['user-data']),
    canceledDetach.before,
    await bindings(page, team),
    canceledDetach.staged.binding.draftOwner
  );
  const beforeCancel = canceledDetach.before.receipt;
  await canceled.dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await canceled.dialog.waitFor({ state: 'hidden' });
  const afterCancel = await poll('Cancel restores the original saved funding receipt', async () =>
    (await bindings(page, team)).find((binding) => binding.memberName === managedMember)
  );
  assert.equal(afterCancel?.gatewayUsageRef, beforeCancel.gatewayUsageRef);
  assert.equal(afterCancel?.boundAt, beforeCancel.boundAt);
  assertNativeGatewayReceiptRestored(
    await readNativeGatewayStore(desktop.dirs['user-data']),
    canceledDetach.before
  );
  const canceledSaved = await invokeBounded<TeamCreateRequest | null>(
    page,
    'teams',
    'getSavedRequest',
    team
  );
  assert.equal(
    canceledSaved?.members.find((member) => member.name === managedMember)?.model,
    beforeCancel.managedModelRoute,
    'Cancel must preserve the persisted GetTok model route'
  );

  onStage?.('open-saved-editor');
  const { dialog, target } = await openSavedMemberEditor(desktop, team, managedMember);
  const savedDetach = await selectOrdinary(desktop, target, fixture, team, managedMember, onStage);
  onStage?.('save-editor');
  assertNativeGatewayDetachRetained(
    await readNativeGatewayStore(desktop.dirs['user-data']),
    savedDetach.before,
    await bindings(page, team),
    savedDetach.staged.binding.draftOwner
  );
  assert.equal(savedDetach.before.receipt.gatewayUsageRef, beforeCancel.gatewayUsageRef);
  assert.equal(savedDetach.before.receipt.boundAt, beforeCancel.boundAt);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  onStage?.('wait-editor-close');
  await dialog.waitFor({ state: 'hidden' }).catch(async (error: unknown) => {
    // Failure-only: record the visible Save outcome; it never changes the refusal.
    const outcome = await withDeadline(
      'read the open editor save outcome',
      async () => ({
        error: (await dialog.locator('p.text-red-400').count())
          ? (await dialog.locator('p.text-red-400').first().innerText()).slice(0, 300)
          : null,
        saving: (await dialog.locator('svg.animate-spin').count()) > 0,
        saveDisabled: await dialog.getByRole('button', { name: 'Save', exact: true }).isDisabled(),
      }),
      10_000
    ).catch(() => null);
    await page
      .screenshot({ path: path.join(desktop.dirs.evidence, 'detach-editor-open.png') })
      .catch(() => undefined);
    throw new Error(
      `Editor stayed open ${JSON.stringify(outcome)}: ${error instanceof Error ? error.message : String(error)}`
    );
  });
  onStage?.('verify-saved-request');
  const saved = await invokeBounded<TeamCreateRequest | null>(
    page,
    'teams',
    'getSavedRequest',
    team
  );
  await waitForSavedGatewayDetach(desktop, team, savedDetach);
  assert(
    !(await bindings(page, team)).some((binding) => binding.memberName === managedMember),
    'The saved ordinary model and funding detach must commit together'
  );
  assert.equal(
    saved?.members.find((member) => member.name === managedMember)?.providerId,
    'opencode'
  );
  assert.equal(
    saved?.members.find((member) => member.name === managedMember)?.model,
    `${ordinaryProvider}/${fixture.modelId}`
  );
  onStage?.('verify-lead-binding');
  assert(
    (await bindings(page, team)).some((binding) => binding.memberName === 'team-lead'),
    'Other participant funding remains owned'
  );
}
