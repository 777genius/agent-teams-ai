import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { captureNativeLaunchDiagnostics } from './launchDiagnostics.mts';
import {
  invoke,
  poll,
  type DesktopFixture,
  type Locator,
  type NativeFixture,
  type Page,
} from './support.mts';
import type { GatewayMemberBindingDto } from '../../../src/features/gateway-provider/contracts/index.ts';
import type { TeamProjectContextView } from '../../../src/features/team-project-context/contracts/index.ts';
import type {
  TeamAgentRuntimeSnapshot,
  TeamCreateRequest,
} from '../../../src/shared/types/team.ts';
export const ordinaryProvider = 'native-e2e-ordinary';
export const managedMember = 'metered';
export const exhaustionMember = 'exhaustion';
export const ordinaryMember = 'ordinary';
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
  await writeFile(
    path.join(desktop.dirs.claude, 'agent-teams-config.json'),
    JSON.stringify({
      general: { appLocale: 'en', agentLanguage: 'en', theme: 'dark', defaultTab: 'dashboard' },
    }),
    { mode: 0o600 }
  );
}
export function bindings(page: Page, team: string): Promise<GatewayMemberBindingDto[]> {
  return invoke(page, 'gatewayProvider', 'listGatewayBindings', team);
}
async function openModel(row: Locator): Promise<void> {
  if (!(await row.locator('[data-testid="team-model-selector-provider-tabs"]').count()))
    await row.getByRole('button', { name: /provider,/i }).click();
}
async function chooseGetTok(
  page: Page,
  row: Locator,
  fixture: NativeFixture,
  team: string,
  member: string
): Promise<GatewayMemberBindingDto> {
  const unresolved = row.getByRole('combobox', { name: 'Choose team provider', exact: true });
  if (await unresolved.count()) {
    await unresolved.click();
    assert(
      (await page.getByRole('option').first().textContent())?.includes('GetTok'),
      'GetTok must be first for an unresolved lead'
    );
    await page.getByRole('option', { name: 'GetTok', exact: true }).click();
  } else await openModel(row);
  const tabs = row.locator('[data-testid="team-model-selector-provider-tabs"]');
  assert(
    (await tabs.getByRole('tab').first().textContent())?.includes('GetTok'),
    'GetTok must be first in the existing provider list'
  );
  await row.locator('[data-testid="team-model-selector-provider-nav-gettok"]').click();
  const option = row.locator(
    `[data-testid="gettok-model-option"][data-model-id=${JSON.stringify(fixture.modelId)}][data-group-id=${JSON.stringify(fixture.groupId)}]`
  );
  await poll('eligible native model enabled', async () => !(await option.isDisabled()));
  await option.click();
  return poll(`managed ${member} receipt`, async () =>
    (await bindings(page, team)).find(
      (binding) => binding.memberName === member && binding.managed?.modelId === fixture.modelId
    )
  );
}
/**
 * selectOrdinary switches one member to the ordinary local model through rendered controls.
 * Its stage callback localizes joined E2E failures without logging prompts, credentials or raw errors.
 */
async function selectOrdinary(
  page: Page,
  row: Locator,
  fixture: NativeFixture,
  team: string,
  member: string,
  onStage?: (stage: string) => void
): Promise<void> {
  onStage?.('open-model-selector');
  await openModel(row);
  onStage?.('open-local-models');
  await row.locator('[data-testid="team-model-selector-provider-nav-local-models"]').click();
  onStage?.('wait-managed-binding-clear');
  await poll(
    'same-runtime ordinary selection clears only its funding',
    async () => !(await bindings(page, team)).some((binding) => binding.memberName === member)
  );
  onStage?.('find-ordinary-model');
  const model = row.locator(
    `[data-testid="team-model-selector-model-option"][data-model-id=${JSON.stringify(`${ordinaryProvider}/${fixture.modelId}`)}]`
  );
  onStage?.('wait-ordinary-model');
  await model.waitFor({ timeout: 60_000 });
  onStage?.('validate-ordinary-model');
  assert.equal(
    await model.getAttribute('aria-disabled'),
    'false',
    'The ordinary fixture model must actually be eligible'
  );
  onStage?.('select-ordinary-model');
  await model.click();
}
export async function prepareTeamThroughUi(
  desktop: DesktopFixture,
  fixture: NativeFixture,
  team: string
): Promise<GatewayMemberBindingDto[]> {
  const page = desktop.page;
  // View navigation only. Connection/model mutations use actual rendered controls.
  await page.evaluate(
    `window.__agentTeamsDevStore.getState().openTeamsTab(${JSON.stringify(desktop.dirs.sandbox)})`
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
  if ((await sync.getAttribute('aria-checked')) === 'true') await sync.click();
  const lead = await chooseGetTok(
    page,
    create.locator('[data-role="lead-row"]'),
    fixture,
    team,
    'team-lead'
  );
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
  await sync.click();
  assert.deepEqual(
    (await bindings(page, team)).map((binding) => binding.memberName),
    ['team-lead'],
    'Model sync must never allocate or copy lead funding'
  );
  await sync.click();
  const member = await chooseGetTok(page, metered, fixture, team, managedMember);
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
  await chooseGetTok(page, ordinary, fixture, team, ordinaryMember);
  await selectOrdinary(page, ordinary, fixture, team, ordinaryMember);
  const current = await bindings(page, team);
  assert.deepEqual(
    current.map((binding) => binding.memberName).sort(),
    ['team-lead', managedMember, exhaustionMember].sort()
  );
  await desktop.evidence('ui-distinct-managed-recipients.json', current);
  await page.screenshot({
    path: path.join(desktop.dirs.evidence, 'ui-lead-member-ordinary.png'),
    fullPage: true,
  });
  const launch = create.locator('#launch-team');
  if ((await launch.getAttribute('aria-checked')) === 'true') await launch.click();
  await create.getByRole('button', { name: 'Create', exact: true }).click();
  await create.waitFor({ state: 'hidden', timeout: 60_000 });
  const saved = await invoke<TeamCreateRequest | null>(page, 'teams', 'getSavedRequest', team);
  const savedMember = saved?.members.find((item) => item.name === managedMember);
  const savedExhaustionMember = saved?.members.find((item) => item.name === exhaustionMember);
  const savedBindings = await bindings(page, team);
  const savedFunding = current.map((expected) => {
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
    exhaustionModelMatchesRoute: savedExhaustionMember?.model === exhaustionBinding.managedModelRoute,
    exhaustionRawModelMatchesFixture: exhaustionBinding.managed?.modelId === fixture.modelId,
    exhaustionProviderMatchesSelection: savedExhaustionMember?.providerId === exhaustionBinding.managed?.runtimeId,
  });
  assert.equal(savedBindings.length, current.length, 'Saving must preserve the selected funding');
  assert(
    savedFunding.every((binding) => binding.present && binding.sameSource && binding.sameKey),
    'Saving must preserve the exact lead and teammate funding sources'
  );
  assert(saved && saved.providerId === 'opencode', 'The actual saved lead engine is OpenCode');
  assert(
    saved.model === lead.managed?.modelId || saved.model === lead.managedModelRoute,
    'The saved lead model must still belong to the selected native binding'
  );
  assert.equal(savedMember?.providerId, 'opencode');
  assert.equal(savedExhaustionMember?.providerId, 'opencode');
  assert(exhaustionBinding.managedModelRoute, 'The selected exhaustion member must have a managed route');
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
    'Saving the funded teammate must preserve its exact selected native route'
  );
  assert.equal(
    saved.members.find((item) => item.name === ordinaryMember)?.model,
    `${ordinaryProvider}/${fixture.modelId}`
  );
  return current;
}
/** Materialize the saved draft once; later launches must not replay its one-time work. */
export async function launchOwnedTeam(
  desktop: DesktopFixture,
  team: string,
  mode: 'saved-draft' | 'existing-team'
): Promise<string> {
  const page = desktop.page;
  assert(mode === 'saved-draft' || mode === 'existing-team');
  const selectedBindings = await bindings(page, team);
  const lead = selectedBindings.find((binding) => binding.memberName === 'team-lead');
  const saved = await invoke<TeamCreateRequest | null>(page, 'teams', 'getSavedRequest', team);
  const receipt = mode === 'saved-draft' ? 'runtime-first-launch.json' : 'runtime-relaunch.json';
  await desktop.evidence(receipt, {
    mode,
    stage: 'request',
    leadBindingPresent: Boolean(lead?.managed),
    leadModelMatchesSelection: Boolean(saved?.model && saved.model === lead?.managed?.modelId),
    leadModelMatchesRoute: Boolean(saved?.model && saved.model === lead?.managedModelRoute),
  });
  assert(lead?.managed && lead.managedModelRoute, 'The saved native lead must retain its binding');
  if (mode === 'saved-draft') {
    assert(saved && !saved.prompt?.trim(), 'The synthetic saved draft must have no work prompt');
  }
  const launched = await invoke<{ runId: string }>(page, 'teams', 'launchTeam', {
    teamName: team,
    cwd: desktop.dirs.sandbox,
    // The ordinary owner materializes config-only drafts. Its bootstrap-only
    // refusal protects saved work and remains required for the first launch.
    ...(mode === 'existing-team' ? { bootstrapOnly: true } : {}),
    allowExperimentalLocalModels: true,
  });
  assert(typeof launched.runId === 'string' && launched.runId.length > 0);
  try {
    const prepared = await invoke<TeamCreateRequest | null>(page, 'teams', 'getSavedRequest', team);
    const preparedLead = (await bindings(page, team)).find(
      (binding) => binding.memberName === 'team-lead'
    );
    await desktop.evidence(receipt, {
      mode,
      stage: 'accepted',
      leadBindingPresent: Boolean(preparedLead?.managed),
      sameLeadSource: preparedLead?.gatewayUsageRef === lead.gatewayUsageRef,
      leadModelMatchesSelection: prepared?.model === lead.managed.modelId,
      leadModelMatchesRoute: prepared?.model === lead.managedModelRoute,
    });
    assert.equal(preparedLead?.gatewayUsageRef, lead.gatewayUsageRef);
    await poll(
      'actual OpenCode team readiness',
      async () => {
        const progress = await invoke<{ state: string; error?: string; message?: string }>(
          page,
          'teams',
          'getProvisioningStatus',
          launched.runId
        );
        await desktop.evidence('runtime-progress.json', progress);
        assert(
          !['failed', 'cancelled', 'disconnected'].includes(progress.state),
          `Runtime ${progress.state}: ${progress.error ?? progress.message ?? ''}`
        );
        return progress.state === 'ready';
      },
      240_000
    );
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
    const currentBindings = await bindings(page, team);
    const sameLeadSource =
      currentBindings.find((binding) => binding.memberName === 'team-lead')?.gatewayUsageRef ===
      lead.gatewayUsageRef;
    assert.deepEqual(
      currentBindings.map((binding) => [binding.memberName, binding.gatewayUsageRef]).sort(),
      selectedBindings.map((binding) => [binding.memberName, binding.gatewayUsageRef]).sort(),
      'Preparing the project copy must preserve every logical participant funding source'
    );
    // Saved models are authored intent. The public live snapshot observes the
    // qualified route actually prepared for this execution and its session.
    const runtime = await poll('qualified funded runtime observations', async () => {
      const snapshot = await invoke<TeamAgentRuntimeSnapshot>(
        page,
        'teams',
        'getTeamAgentRuntime',
        context.executionTeamName
      );
      await desktop.evidence('actual-team-runtime.json', snapshot);
      return snapshot.teamName === context.executionTeamName &&
        snapshot.runId === launched.runId &&
        currentBindings.every((binding) => {
          const member = snapshot.members[binding.memberName];
          return (
            member?.providerId === 'opencode' &&
            member.runtimeModel === binding.managedModelRoute &&
            Boolean(member.runtimeSessionId)
          );
        })
        ? snapshot
        : false;
    });
    await desktop.evidence('runtime-project-context.json', {
      mode,
      state: context.state,
      contextMode: context.mode,
      distinctExecutionTeam: context.executionTeamName !== team,
      sameRun: runtime.runId === launched.runId,
      leadModelMatchesRoute: runtime.members['team-lead']?.runtimeModel === lead.managedModelRoute,
      sameLeadSource,
    });
    return context.executionTeamName;
  } catch (error) {
    await captureNativeLaunchDiagnostics(desktop, team, launched.runId).catch(() => undefined);
    throw error;
  }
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
  onStage?.('open-team-tab');
  await page.evaluate(
    `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(team)},${JSON.stringify(desktop.dirs.sandbox)})`
  );
  onStage?.('wait-edit-team-button');
  const editButton = page.getByRole('button', { name: 'Edit team', exact: true });
  await editButton.waitFor({ state: 'visible', timeout: 60_000 });
  onStage?.('open-edit-dialog');
  await editButton.click();
  const dialog = page.getByRole('dialog');
  onStage?.('wait-edit-dialog');
  await dialog.waitFor({ state: 'visible', timeout: 60_000 });
  const rows = dialog.locator('[data-role="member-row"]');
  onStage?.('find-managed-member-row');
  let target: Locator | undefined;
  for (let index = 0; index < (await rows.count()); index++) {
    const row = rows.nth(index),
      name = row.getByRole('textbox').first();
    if ((await name.count()) && (await name.inputValue()) === managedMember) {
      target = row;
      break;
    }
  }
  assert(target, 'Saved participant editor must expose the metered member');
  await selectOrdinary(page, target, fixture, team, managedMember, onStage);
  onStage?.('save-editor');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  onStage?.('wait-editor-close');
  await dialog.waitFor({ state: 'hidden' });
  onStage?.('verify-saved-request');
  const saved = await invoke<TeamCreateRequest | null>(page, 'teams', 'getSavedRequest', team);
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
