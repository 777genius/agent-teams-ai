/**
 * Actual Desktop + native GetTok joined scenario. PostgreSQL, Redis, GetTok and
 * the payment SDK fixture must be siblings in this command's process tree.
 * Nothing here creates native grants/keys or changes usage/billing records.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

import { startMockUpstream } from './gateway-provider/mockUpstream.ts';
import {
  assertSharedStatus,
  authorizeDesktop,
  openSubscriptionCard,
} from './gettok-native/browserFlow.mts';
import { expectAllowanceRefusal, expectExhaustedPeriod } from './gettok-native/exhaustionProof.mts';
import {
  assertNoSecretFields,
  assertQualifiedRequests,
  assertSecureCustody,
  expectOutput,
  installActualOpenCode,
  nativeMaximumInputBytes,
  nativeMaximumOutputTokens,
  sendTurn,
} from './gettok-native/runtimeProof.mts';
import {
  createDesktopFixture,
  invoke,
  loadFixture,
  nativeSnapshot,
  poll,
} from './gettok-native/support.mts';
import {
  bindings,
  configureOrdinaryRuntime,
  detachPaidMemberThroughUi,
  launchOwnedTeam,
  managedMember,
  ordinaryMember,
  prepareTeamThroughUi,
} from './gettok-native/teamFlow.mts';
import {
  assertSourcePartitions,
  expectBucket,
  expectOrdinaryRun,
} from './gettok-native/usageProof.mts';

async function run(): Promise<void> {
  const fixture = await loadFixture();
  const desktop = await createDesktopFixture(fixture);
  const team = `native-gettok-${Date.now().toString(36)}`;
  const day = new Date().toISOString().slice(0, 10);
  let running = false;
  let upstream: Awaited<ReturnType<typeof startMockUpstream>> | undefined;
  const completed: string[] = [];

  try {
    upstream = await startMockUpstream({
      port: 18423,
      host: '127.0.0.1',
      nativeReadOnlyToolPath: path.join(desktop.dirs.sandbox, 'README.md'),
      usage: ({ prompt }) => ({
        input: prompt.includes('NATIVE_GETTOK_COST_3')
          ? 3000
          : prompt.includes('NATIVE_GETTOK_COST_2')
            ? 2000
            : prompt.includes('NATIVE_GETTOK_COST_5')
              ? 5000
              : 0,
        output: 0,
      }),
    });
    await configureOrdinaryRuntime(
      desktop,
      fixture,
      upstream.baseUrl,
      randomBytes(32).toString('hex')
    );
    await desktop.start();
    await installActualOpenCode(desktop);
    await authorizeDesktop(desktop, fixture);
    const originalPaidStatus = await nativeSnapshot(desktop.page);
    await assertSharedStatus(desktop);
    completed.push('actual-browser-pkce-and-shared-status');

    const owned = await prepareTeamThroughUi(desktop, fixture, team);
    assertNoSecretFields(owned);
    const lead = owned.find((binding) => binding.memberName === 'team-lead');
    const member = owned.find((binding) => binding.memberName === managedMember);
    assert(lead?.managed && member?.managed);
    const identity = await assertSecureCustody(desktop);
    completed.push('gettok-first-lead-teammate-sync-and-same-runtime-detach');

    await launchOwnedTeam(desktop, team);
    running = true;
    await sendTurn(
      desktop,
      team,
      'team-lead',
      'Output only this exact token: STRICT_LAUNCH_NATIVE_LEAD'
    );
    await expectOutput(desktop, team, 'team-lead', 'STRICT_LAUNCH_NATIVE_LEAD');
    const nativeRequests = upstream.calls.filter(
      (call) => call.expectedResponse === 'STRICT_LAUNCH_NATIVE_LEAD'
    );
    assertQualifiedRequests(nativeRequests, nativeMaximumOutputTokens);
    await sendTurn(
      desktop,
      team,
      ordinaryMember,
      'Output only this exact token: STRICT_LAUNCH_NATIVE_ORDINARY'
    );
    await expectOutput(desktop, team, ordinaryMember, 'STRICT_LAUNCH_NATIVE_ORDINARY');
    assertQualifiedRequests(
      upstream.calls.filter((call) => call.expectedResponse === 'STRICT_LAUNCH_NATIVE_ORDINARY'),
      8_192
    );
    await desktop.evidence('qualified-request-profile.json', {
      runtimeVersion: '1.19.5',
      maximumOutputTokens: nativeMaximumOutputTokens,
      maximumInputBytes: nativeMaximumInputBytes,
      inputUsdPerToken: '0.001',
      outputUsdPerToken: '0',
      nativeRequests,
    });

    await sendTurn(
      desktop,
      team,
      managedMember,
      'NATIVE_GETTOK_COST_3. Output only this exact token: STRICT_LAUNCH_NATIVE_COST_THREE'
    );
    await expectOutput(desktop, team, managedMember, 'STRICT_LAUNCH_NATIVE_COST_THREE');
    const first = await expectBucket(
      desktop,
      team,
      member.gatewayUsageRef,
      fixture.modelId,
      3,
      day
    );
    assert.equal(
      new Date().toISOString().slice(0, 10),
      day,
      'Run straddled UTC midnight; rerun the same-day fixture'
    );
    await sendTurn(
      desktop,
      team,
      managedMember,
      'NATIVE_GETTOK_COST_2. Output only this exact token: STRICT_LAUNCH_NATIVE_COST_TWO'
    );
    await expectOutput(desktop, team, managedMember, 'STRICT_LAUNCH_NATIVE_COST_TWO');
    const second = await expectBucket(
      desktop,
      team,
      member.gatewayUsageRef,
      fixture.modelId,
      5,
      day
    );
    assert.equal(first.id, second.id, 'A cumulative read must replace the same exact bucket');
    assert.equal(second.cost.billableUsd - first.cost.billableUsd, 2);
    await desktop.evidence('native-authoritative-three-to-five.json', { first, second });
    completed.push('actual-lead-and-teammate-dispatch-and-cumulative-three-to-five');

    await sendTurn(
      desktop,
      team,
      managedMember,
      'NATIVE_GETTOK_TOOL_READ. Read the fixture README using the actual read tool, then reply.'
    );
    await poll('actual OpenCode read result returned to native inference', async () =>
      upstream!.events.some((event) => event.kind === 'tool_result')
    );
    await expectOutput(desktop, team, managedMember, 'NATIVE_TOOL_RESULT_OK');
    completed.push('actual-read-tool-and-response-fidelity');
    await assertSourcePartitions(desktop, team);
    await invoke(desktop.page, 'teams', 'stop', team);
    running = false;
    await detachPaidMemberThroughUi(desktop, fixture, team);
    const retained = await expectBucket(
      desktop,
      team,
      member.gatewayUsageRef,
      fixture.modelId,
      5,
      day
    );
    assert.equal(retained.id, second.id);
    completed.push('retained-history-after-saved-editor-detach');

    await desktop.stop();
    await desktop.start();
    await poll('restart decrypts and refreshes the existing native connection', async () => {
      const state = await nativeSnapshot(desktop.page);
      return state.phase === 'connected' && state.accountId === fixture.userId && !state.stale;
    });
    assert.deepEqual(
      await assertSecureCustody(desktop),
      identity,
      'Restart must reuse the same durable installation and grant'
    );
    const afterRestart = await bindings(desktop.page, team);
    assert(afterRestart.some((binding) => binding.managed?.bindingId === lead.managed!.bindingId));
    assert(!afterRestart.some((binding) => binding.memberName === managedMember));
    assert.equal(
      (await expectBucket(desktop, team, member.gatewayUsageRef, fixture.modelId, 5, day)).id,
      second.id
    );
    const ordinaryStart = Date.now();
    await launchOwnedTeam(desktop, team);
    running = true;
    await sendTurn(
      desktop,
      team,
      managedMember,
      'Output only this exact token: STRICT_LAUNCH_NATIVE_DETACHED'
    );
    await expectOutput(desktop, team, managedMember, 'STRICT_LAUNCH_NATIVE_DETACHED');
    await desktop.evidence(
      'same-runtime-ordinary-relaunch.json',
      await expectOrdinaryRun(desktop, team, managedMember, ordinaryStart)
    );
    await sendTurn(
      desktop,
      team,
      'team-lead',
      'Output only this exact token: STRICT_LAUNCH_NATIVE_RESTART'
    );
    await expectOutput(desktop, team, 'team-lead', 'STRICT_LAUNCH_NATIVE_RESTART');
    completed.push('real-secure-restart-and-next-ordinary-runtime-launch');

    const holdsBefore = upstream.events.filter((event) => event.kind === 'hold_started').length;
    const held = sendTurn(
      desktop,
      team,
      'team-lead',
      'NATIVE_GETTOK_HOLD. Wait for the fixture response.'
    ).catch(() => undefined);
    await poll(
      'cancellable request reached actual upstream',
      async () =>
        upstream!.events.filter((event) => event.kind === 'hold_started').length > holdsBefore
    );
    await invoke(desktop.page, 'teams', 'stop', team);
    running = false;
    await held;
    await poll('actual runtime stop propagates upstream cancellation', async () =>
      upstream!.events.some((event) => event.kind === 'cancelled')
    );
    completed.push('actual-runtime-cancellation');

    await launchOwnedTeam(desktop, team);
    running = true;
    await sendTurn(
      desktop,
      team,
      'team-lead',
      'NATIVE_GETTOK_COST_5. Output only this exact token: STRICT_LAUNCH_NATIVE_COST_FIVE'
    );
    await expectOutput(desktop, team, 'team-lead', 'STRICT_LAUNCH_NATIVE_COST_FIVE');
    await desktop.evidence(
      'native-exhausted-original-period.json',
      await expectExhaustedPeriod(desktop, originalPaidStatus)
    );
    const refusal = await expectAllowanceRefusal(desktop, team, () => upstream!.calls.length);
    await invoke(desktop.page, 'teams', 'stop', team);
    running = false;
    assert.equal(upstream.calls.length, refusal.callsBefore);
    assert.equal(
      (await expectBucket(desktop, team, member.gatewayUsageRef, fixture.modelId, 5, day)).id,
      second.id,
      'Exhaustion must retain the retired teammate source without rewriting its cost'
    );
    // The canceled lead request may keep its analytics range incomplete. Fresh
    // paid-period status and the parent's native SQL witness prove settled cost 10.
    completed.push('actual-paid-period-exhaustion-and-explicit-runtime-refusal');
    await assertSourcePartitions(desktop, team);
    await assertSharedStatus(desktop);
    await openSubscriptionCard(desktop.page);
    await desktop.page
      .locator('[data-testid="gettok-subscription-card"]:visible')
      .first()
      .getByRole('button', { name: 'Disconnect', exact: true })
      .click();
    await poll(
      'native disconnect acknowledged by owner',
      async () => (await nativeSnapshot(desktop.page)).phase === 'disconnected'
    );
    assert.equal(
      (await expectBucket(desktop, team, member.gatewayUsageRef, fixture.modelId, 5, day)).id,
      second.id,
      'Disconnect must retain settled history even when a new analytics read is unavailable'
    );
    completed.push('acknowledged-disconnect-retains-history');
    assertQualifiedRequests(upstream.calls);
    await desktop.evidence('passed.json', {
      passed: true,
      team,
      completed,
      actualUpstreamCalls: upstream.calls,
      actualRuntimeEvents: upstream.events,
    });
    console.log(`Native GetTok joined Desktop scenario passed. Evidence: ${desktop.dirs.evidence}`);
  } catch {
    await desktop.evidence('failed.json', {
      passed: false,
      team,
      completed,
      error: 'NATIVE_GETTOK_JOINED_SCENARIO_FAILED',
    });
    console.error(
      `Native GetTok joined Desktop scenario failed. Evidence: ${desktop.dirs.evidence}`
    );
    process.exitCode = 1;
  } finally {
    if (running) await invoke(desktop.page, 'teams', 'stop', team).catch(() => undefined);
    await desktop.stop();
    await upstream?.close();
  }
}

await run().catch(() => {
  console.error('Native GetTok joined scenario setup or cleanup failed.');
  process.exitCode = 1;
});
