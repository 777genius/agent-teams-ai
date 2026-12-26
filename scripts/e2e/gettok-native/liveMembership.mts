import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { devNull } from 'node:os';

import { startGroupChatModelServer, type Json } from '../group-chat-model-server.ts';
import {
  assertQualifiedRequests,
  expectOutput,
  expectRecipientRetirement,
  nativeMaximumOutputTokens,
  sendTurn,
} from './runtimeProof.mts';
import {
  configureNativeClaudeRuntime,
  assertNativeClaudeRuntimeSelection,
  HOST_READ_POLL_PAUSE_MS,
  HOST_RUNTIME_POLL_PAUSE_MS,
  invokeBounded,
  poll,
  POLL_TIMEOUT_MS,
  withDeadline,
  type DesktopFixture,
  type Locator,
  type NativeFixture,
} from './support.mts';
import {
  addManagedMemberThroughUi,
  bindings,
  launchOwnedTeam,
  openModel,
  removeManagedMemberThroughUi,
  saveOnlyTeamThroughUi,
  waitForFixtureProject,
} from './teamFlow.mts';
import { assertPaidRunOwnership, readLedger } from './usageProof.mts';
import { parseHostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection.ts';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections.ts';
import type { BackendOperationResult } from '../../../src/features/agent-backend/contracts/operations.ts';
import type { BackendRosterConfiguration } from '../../../src/features/agent-backend/contracts/roster.ts';
import type { GatewayMemberBindingDto } from '../../../src/features/gateway-provider/contracts/index.ts';
import type {
  TeamAgentRuntimeSnapshot,
  TeamCreateRequest,
} from '../../../src/shared/types/team.ts';
import type { MockUpstream, MockUpstreamCall } from '../gateway-provider/mockUpstream.ts';

// Concrete model admitted by the frozen native Claude binary; not a curated fallback.
export const liveClaudeModel = 'claude-opus-5-5';
export const liveOrdinaryPeer = 'live-peer';
export const liveManagedMember = 'live-managed';
export const liveManagedToken = 'STRICT_LAUNCH_NATIVE_LIVE_ADDED';
export const liveClaudeTokens = [
  'NATIVE_GETTOK_CLAUDE_LEAD_BEFORE',
  'NATIVE_GETTOK_CLAUDE_PEER_BEFORE',
  'NATIVE_GETTOK_CLAUDE_LEAD_AFTER',
  'NATIVE_GETTOK_CLAUDE_PEER_AFTER',
] as const;
const peers = ['team-lead', liveOrdinaryPeer] as const;

const text = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(text).join('\n');
  if (value && typeof value === 'object' && (value as Json).type === 'text')
    return String((value as Json).text ?? '');
  return '';
};

/** Scripts inference only. Native readiness, tools and delivery stay with the actual Host/CLI. */
export function createLiveClaudeOracle() {
  const observations: { kind: string; model: string; tools: number }[] = [];
  const respond = (body: Json) => {
    assert(typeof body.model === 'string' && body.model.length > 0 && body.model.length <= 256);
    const messages = Array.isArray(body.messages) ? (body.messages as Json[]) : [];
    const users = messages.filter((message) => message.role === 'user');
    const prompt = text(users.at(-1)?.content)
      .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
      .trim();
    const tools = Array.isArray(body.tools) ? body.tools.length : 0;
    let kind: string;
    let reply: string;
    if (prompt === 'Reply only OK. Do not use tools, access files or run commands.') {
      assert.equal(users.length, 1);
      assert(messages.every((message) => ['user', 'system'].includes(String(message.role))));
      assert.equal(tools, 0, 'Ordinary model admission is a model-only probe');
      assert(observations.filter((entry) => entry.kind === 'probe').length < 8);
      kind = 'probe';
      reply = 'OK';
    } else if (prompt.startsWith('[SUGGESTION MODE:')) {
      // The native CLI asks for a next-prompt suggestion after each turn. It is neither a business
      // turn nor a model admission; an empty answer means no suggestion.
      assert(observations.filter((entry) => entry.kind === 'suggestion').length < 64);
      kind = 'suggestion';
      reply = '';
    } else {
      assert.equal(body.model, liveClaudeModel, 'Business turns use the selected ordinary model');
      const token = [...prompt.matchAll(/Output only this exact token: ([A-Z0-9_]+)/g)].at(-1)?.[1];
      assert(
        token && liveClaudeTokens.some((expected) => expected === token),
        'The isolated Claude server refuses unplanned business requests'
      );
      assert(
        !observations.some((entry) => entry.kind === token),
        'One physical response per owned turn'
      );
      kind = token;
      reply = token;
    }
    observations.push({ kind, model: String(body.model), tools });
    return { id: `native_live_${observations.length}`, text: reply };
  };
  return {
    respond,
    observations,
    assertCompleted() {
      for (const token of liveClaudeTokens)
        assert.equal(observations.filter((entry) => entry.kind === token).length, 1);
    },
  };
}

export async function startLiveMembershipClaude(desktop: DesktopFixture) {
  const oracle = createLiveClaudeOracle();
  // Raw prompts never enter evidence. This separate listener cannot charge GetTok.
  const server = await startGroupChatModelServer(devNull, oracle.respond, liveClaudeModel);
  try {
    const selection = await configureNativeClaudeRuntime(desktop, server.baseUrl);
    return { ...server, oracle, selection };
  } catch (error) {
    await server.close();
    throw error;
  }
}

/** A stop/relaunch, changed generation or provider cannot satisfy live continuity. */
export function assertLivePeerContinuity(
  before: TeamAgentRuntimeSnapshot,
  after: TeamAgentRuntimeSnapshot
): void {
  assert(before.runId, 'The original ordinary team must have a live Host run');
  assert.equal(after.teamName, before.teamName);
  assert.equal(after.runId, before.runId, 'Live membership must not replace the team run');
  for (const name of peers) {
    const original = before.members[name];
    const current = after.members[name];
    assert(original?.alive && original.runtimeGeneration);
    assert.equal(original.providerId, 'anthropic');
    assert(current?.alive, `The original ${name} must remain alive`);
    assert.equal(current.providerId, original.providerId);
    assert.equal(
      current.runtimeGeneration,
      original.runtimeGeneration,
      'Live membership must preserve each ordinary generation'
    );
    assert.equal(current.runtimeModel, original.runtimeModel);
  }
}

export function assertLiveManagedRequests(calls: readonly MockUpstreamCall[], fingerprint: string) {
  assert(calls.length <= 32, 'The live addition has a finite inference request budget');
  assertQualifiedRequests(calls, {
    outputTokens: nativeMaximumOutputTokens,
    outputControl: 'max_completion_tokens',
    authFingerprint: fingerprint,
  });
  assert(calls.some((call) => call.expectedResponse === liveManagedToken));
  assert(
    calls.every((call) => call.inputTokens === 0 && call.outputTokens === 0),
    'Live membership must remain in the existing zero-cost portion of the financial oracle'
  );
}

async function readHost(
  desktop: DesktopFixture,
  team: string,
  operation: 'team.roster.read' | 'runtime.read',
  payload: object = {},
  commandId: string = randomUUID()
) {
  const result = await invokeBounded<BackendOperationResult>(
    desktop.page,
    'agentBackend',
    'invoke',
    {
      handle: { handleId: parseHostTeamSelectionKey(team) },
      commandId,
      operation,
      payload,
    }
  );
  assert(result.ok, 'The original live Host owner must remain readable');
  return result.value;
}

async function readRoster(desktop: DesktopFixture, team: string) {
  const value = await readHost(desktop, team, 'team.roster.read');
  assert(value && 'removedMembers' in value && 'members' in value);
  return value as BackendRosterConfiguration;
}

async function sendClaudeTurn(
  desktop: DesktopFixture,
  team: string,
  member: string,
  token: string
) {
  const sent = await sendTurn(desktop, team, member, `Output only this exact token: ${token}`);
  await expectOutput(desktop, team, member, token, sent.messageId);
}

/** Non-waiting reads: a missing option must not terminate the enclosing readiness poll. */
export async function observeLiveClaudeModelOption(count: (selector: string) => Promise<number>) {
  const options = '[data-testid="team-model-selector-model-option"]';
  const target = `${options}[data-model-id="${liveClaudeModel}"]`;
  const [optionCount, targetCount, enabledTargetCount] = await Promise.all([
    count(options),
    count(target),
    count(`${target}[aria-disabled="false"]`),
  ]);
  return {
    optionCount,
    targetCount,
    enabledTargetCount,
    ready: targetCount === 1 && enabledTargetCount === 1,
  };
}

async function chooseClaude(
  desktop: DesktopFixture,
  row: Locator,
  reportStage: (stage: string) => void
) {
  reportStage('resolve-provider');
  const unresolved = row.getByRole('combobox', { name: 'Choose team provider', exact: true });
  if (await unresolved.count()) {
    await unresolved.click();
    await desktop.page.getByRole('option', { name: 'Anthropic', exact: true }).click();
  }
  reportStage('open-model-selector');
  await openModel(row);
  reportStage('wait-provider-enabled');
  const provider = row.locator('[data-testid="team-model-selector-provider-nav-anthropic"]');
  await poll(
    'ordinary Claude selection becomes available',
    async () => !(await provider.isDisabled())
  );
  reportStage('select-provider');
  await provider.click();
  reportStage('wait-model-enabled');
  const model = row.locator(
    `[data-testid="team-model-selector-model-option"][data-model-id="${liveClaudeModel}"]`
  );
  let observation: Awaited<ReturnType<typeof observeLiveClaudeModelOption>> | null = null;
  try {
    await poll('the selected ordinary Claude model is available', async () => {
      observation = await observeLiveClaudeModelOption((selector) => row.locator(selector).count());
      assert(observation.targetCount <= 1, 'Duplicate ordinary Claude model option');
      return observation.ready;
    });
  } catch (error) {
    await desktop
      .evidence('live-membership-claude-model-option-failure.json', { observation })
      .catch(() => undefined);
    throw error;
  }
  reportStage('select-model');
  await model.click();
}

async function createOrdinaryTeam(
  desktop: DesktopFixture,
  authoredName: string,
  reportStage: (stage: string) => void
) {
  reportStage('read-host-owner');
  const page = desktop.page;
  const before = await invokeBounded<BackendConnectionSnapshot>(
    page,
    'agentBackend',
    'getConnections'
  );
  assert.equal(before.state, 'ready');
  assert.equal(before.unavailableOwners?.length ?? 0, 0);
  reportStage('wait-fixture-project-catalog');
  await waitForFixtureProject(desktop);
  reportStage('open-teams-tab');
  await withDeadline(
    'open live membership Create',
    () =>
      page.evaluate(
        `window.__agentTeamsDevStore.getState().openTeamsTab(${JSON.stringify(desktop.dirs.sandbox)})`
      ),
    30_000
  );
  reportStage('open-create-form');
  await page
    .getByRole('button', { name: /^(Create Team|Continue creating)$/ })
    .first()
    .click();
  const create = page.locator('[data-testid="create-team-page"]');
  reportStage('wait-create-form');
  await poll(
    'initialized ordinary team creation',
    async () => (await create.locator('#team-name').inputValue()).length > 0
  );
  reportStage('configure-ordinary-roster');
  await create.locator('#team-name').fill(authoredName);
  const rows = create.locator('[data-role="member-row"]');
  for (let attempt = 0; attempt < 20 && (await rows.count()) > 1; attempt++)
    await rows
      .nth(1)
      .getByRole('button', { name: /^Remove / })
      .click();
  if ((await rows.count()) === 0)
    await create.getByRole('button', { name: 'Add member', exact: true }).click();
  assert.equal(await rows.count(), 1);
  await rows.first().getByRole('textbox').first().fill(liveOrdinaryPeer);
  const sync = create.locator('#sync-models-with-lead');
  if ((await sync.count()) && (await sync.getAttribute('aria-checked')) === 'true')
    await sync.click();
  await chooseClaude(desktop, create.locator('[data-role="lead-row"]'), (stage) =>
    reportStage(`lead-${stage}`)
  );
  // The business oracle requires the concrete, unsuffixed model. The ordinary
  // Create form otherwise applies the user's 1M Opus context preference.
  reportStage('select-standard-claude-context');
  const limitContext = create.locator('#lead-limit-context');
  assert.equal(await limitContext.count(), 1);
  if ((await limitContext.getAttribute('aria-checked')) !== 'true') await limitContext.click();
  await poll(
    'ordinary Claude standard context is selected',
    async () => (await limitContext.getAttribute('aria-checked')) === 'true'
  );
  await chooseClaude(desktop, rows.first(), (stage) => reportStage(`peer-${stage}`));
  assert.equal(await limitContext.getAttribute('aria-checked'), 'true');
  reportStage('verify-empty-draft-funding');
  assert.deepEqual(await bindings(page, authoredName), []);
  const selection = await saveOnlyTeamThroughUi(desktop, authoredName, before, reportStage);
  reportStage('verify-saved-ordinary-roster');
  const saved = await invokeBounded<TeamCreateRequest | null>(
    page,
    'teams',
    'getSavedRequest',
    selection
  );
  reportStage('verify-saved-ordinary-request');
  assert(saved && !saved.prompt?.trim());
  reportStage('verify-saved-ordinary-lead-provider');
  assert.equal(saved.providerId, 'anthropic');
  reportStage('verify-saved-ordinary-context');
  assert.equal(saved.limitContext, true);
  reportStage('verify-saved-ordinary-lead-model');
  assert.equal(saved.model, liveClaudeModel);
  reportStage('verify-saved-ordinary-member-identity');
  assert.equal(saved.members.length, 1);
  assert.equal(saved.members[0]?.name, liveOrdinaryPeer);
  reportStage('verify-saved-ordinary-member-provider');
  assert.equal(saved.members[0]?.providerId ?? saved.providerId, 'anthropic');
  reportStage('verify-saved-ordinary-member-model');
  assert.equal(saved.members[0]?.model, liveClaudeModel);
  reportStage('verify-saved-ordinary-funding');
  assert.deepEqual(await bindings(page, selection), []);
  return { authoredName, selection };
}

const fundingIdentity = (rows: readonly GatewayMemberBindingDto[]) =>
  rows
    .map((binding) =>
      JSON.stringify([
        binding.memberName,
        binding.gatewayUsageRef,
        binding.boundAt,
        binding.managed?.bindingId,
        binding.managed?.keyId,
        binding.managed?.revision,
        binding.managedModelRoute,
      ])
    )
    .sort();

/** The same single Stop attempt must not conceal a prior journey failure. */
export async function cleanupLiveMembership(
  desktop: Pick<DesktopFixture, 'page' | 'evidence'>,
  selection: string,
  primaryFailed: boolean
): Promise<void> {
  try {
    await withDeadline(
      'owned live membership team cleanup',
      () => invokeBounded(desktop.page, 'teams', 'stop', selection),
      30_000
    );
  } catch (error) {
    try {
      await desktop.evidence('live-membership-cleanup-failure.json', {
        acknowledged: false,
        primaryFailurePreserved: primaryFailed,
      });
    } catch {
      // Preserve the original operation or Stop error if evidence storage also fails.
    }
    if (!primaryFailed) throw error;
  }
}

/** Main-managed live membership uses the supported ordinary-Claude-led Host route. */
export async function exerciseLiveMembership(
  desktop: DesktopFixture,
  fixture: NativeFixture,
  protectedTeam: string,
  upstream: MockUpstream,
  managedFingerprint: string,
  claude: Awaited<ReturnType<typeof startLiveMembershipClaude>>,
  reportStage: (stage: string) => void
): Promise<void> {
  await assertNativeClaudeRuntimeSelection(desktop, claude.selection);
  const protectedFunding = fundingIdentity(await bindings(desktop.page, protectedTeam));
  reportStage('create-ordinary-team');
  const owner = await createOrdinaryTeam(
    desktop,
    `native-gettok-live-${Date.now().toString(36)}`,
    (stage) => reportStage(`create-ordinary-team-${stage}`)
  );
  let proved = false;
  let primaryFailed = false;
  try {
    reportStage('launch-ordinary-team');
    const team = await launchOwnedTeam(
      desktop,
      owner.selection,
      'saved-draft',
      'ordinary-claude',
      (stage) => reportStage(`launch-ordinary-team-${stage}`)
    );
    reportStage('verify-ordinary-team-runtime');
    const snapshot = () =>
      invokeBounded<TeamAgentRuntimeSnapshot>(desktop.page, 'teams', 'getTeamAgentRuntime', team);
    const before = await snapshot();
    assertLivePeerContinuity(before, before);
    const originalRoster = await readRoster(desktop, team);
    assert.equal(originalRoster.members.length, 2);
    for (const [index, member] of peers.entries())
      await sendClaudeTurn(desktop, team, member, liveClaudeTokens[index]!);

    reportStage('cancel-new-managed-draft');
    const canceledName = 'live-canceled';
    const arrivalsBefore = upstream.arrivalCount;
    const canceled = await addManagedMemberThroughUi(
      desktop,
      fixture,
      owner.selection,
      canceledName,
      true,
      (stage) => reportStage(`cancel-new-managed-draft-${stage}`)
    );
    reportStage('cancel-new-managed-draft-verify-detach');
    await poll(
      'live cancel discards only the new receipt',
      async () => (await bindings(desktop.page, owner.selection)).length === 0,
      POLL_TIMEOUT_MS,
      HOST_READ_POLL_PAUSE_MS
    );
    await expectRecipientRetirement(desktop, canceled);
    const canceledRuntime = await snapshot();
    assertLivePeerContinuity(before, canceledRuntime);
    assert(!canceledRuntime.members[canceledName]);
    assert.deepEqual(await readRoster(desktop, team), originalRoster);
    assert.equal(upstream.arrivalCount, arrivalsBefore, 'Canceled live enrollment must not infer');

    reportStage('add-managed-member');
    const callStart = upstream.calls.length;
    const added = await addManagedMemberThroughUi(
      desktop,
      fixture,
      owner.selection,
      liveManagedMember,
      false,
      (stage) => reportStage(`add-managed-member-${stage}`),
      {
        ...owner,
        executionTeam: team,
        runId: before.runId!,
        roster: originalRoster,
      }
    );
    reportStage('add-managed-member-verify-receipt');
    assert(added.managed && added.managedModelRoute);
    assert.notEqual(added.gatewayUsageRef, canceled.gatewayUsageRef);
    reportStage('add-managed-member-wait-native-ready');
    const live = await poll(
      'live GetTok OpenCode participant is natively ready',
      async () => {
        const current = await snapshot();
        assertLivePeerContinuity(before, current);
        const target = current.members[liveManagedMember];
        return target?.alive &&
          target.providerId === 'opencode' &&
          target.runtimeGeneration &&
          target.runtimeModel === added.managedModelRoute
          ? current
          : false;
      },
      POLL_TIMEOUT_MS,
      HOST_RUNTIME_POLL_PAUSE_MS
    );
    reportStage('add-managed-member-verify-roster-and-funding');
    const roster = await readRoster(desktop, team);
    const target = roster.members.find((member) => member.name === liveManagedMember);
    const generation = live.members[liveManagedMember]!.runtimeGeneration;
    assert(target && generation);
    const activeBindings = await bindings(desktop.page, owner.selection);
    assert.deepEqual(fundingIdentity(activeBindings), fundingIdentity([added]));
    reportStage('add-managed-member-send-turn');
    const addedTurn = await sendTurn(
      desktop,
      team,
      liveManagedMember,
      `Output only this exact token: ${liveManagedToken}`
    );
    reportStage('add-managed-member-expect-output');
    await expectOutput(desktop, team, liveManagedMember, liveManagedToken, addedTurn.messageId);
    reportStage('add-managed-member-verify-upstream');
    assertLiveManagedRequests(upstream.calls.slice(callStart), managedFingerprint);
    reportStage('add-managed-member-verify-usage-owner');
    await poll('live addition retains its original GetTok usage owner', async () => {
      await invokeBounded(desktop.page, 'tokenUsage', 'refreshSnapshot', {
        teamName: owner.selection,
      });
      const ledger = await readLedger(desktop);
      const runs = Object.values(ledger.runs);
      if (
        !runs.some((run) => run.gatewayUsageRef === added.gatewayUsageRef && run.sources.length > 0)
      )
        return false;
      assertPaidRunOwnership(runs, added.gatewayUsageRef, owner.authoredName, liveManagedMember);
      return true;
    });

    reportStage('remove-live-member');
    // No team stop is issued until after removal and both original peers reply again.
    await removeManagedMemberThroughUi(desktop, owner.selection, liveManagedMember);
    await poll(
      'live removal releases exactly the added generation',
      async () => {
        assertLivePeerContinuity(before, await snapshot());
        const value = await readHost(desktop, team, 'runtime.read', {
          memberId: target.memberId,
          expectedGeneration: generation,
        });
        assert(value && 'generation' in value && 'custody' in value);
        assert.equal(value.memberId, target.memberId);
        assert.equal(value.generation, generation);
        return value.phase === 'closed' && value.custody === 'released' && !value.attached;
      },
      POLL_TIMEOUT_MS,
      HOST_RUNTIME_POLL_PAUSE_MS
    );
    const removed = await readRoster(desktop, team);
    assert(!removed.members.some((member) => member.memberId === target.memberId));
    assert(removed.removedMembers.some((member) => member.memberId === target.memberId));
    await poll(
      'live removal detaches only its committed funding',
      async () => (await bindings(desktop.page, owner.selection)).length === 0,
      POLL_TIMEOUT_MS,
      HOST_READ_POLL_PAUSE_MS
    );
    await expectRecipientRetirement(desktop, added);
    for (const [index, member] of peers.entries())
      await sendClaudeTurn(desktop, team, member, liveClaudeTokens[index + 2]!);
    const after = await snapshot();
    assertLivePeerContinuity(before, after);
    claude.oracle.assertCompleted();
    assert.deepEqual(claude.errors, []);
    assertLiveManagedRequests(upstream.calls.slice(callStart), managedFingerprint);
    assert.deepEqual(
      fundingIdentity(await bindings(desktop.page, protectedTeam)),
      protectedFunding
    );
    await desktop.evidence('main-managed-live-membership.json', {
      owner,
      executionTeam: team,
      runId: before.runId,
      canceledWithoutRuntime: true,
      canceledReceiptRetired: true,
      addedMemberId: target.memberId,
      addedGeneration: generation,
      addedGatewayUsageRef: added.gatewayUsageRef,
      exactGenerationReleased: true,
      recipientRetired: true,
      liveRemovalBeforeTeamStop: true,
      unchangedPeers: peers.map((name) => ({
        name,
        generation: before.members[name]!.runtimeGeneration,
      })),
      bothPeersRepliedAfterRemoval: true,
      protectedFundingUnchanged: true,
      claudeObservations: claude.oracle.observations,
      managedRequests: upstream.calls.slice(callStart),
    });
    proved = true;
  } catch (error) {
    primaryFailed = true;
    throw error;
  } finally {
    if (proved) reportStage('cleanup-ordinary-team');
    await cleanupLiveMembership(desktop, owner.selection, primaryFailed);
  }
}
