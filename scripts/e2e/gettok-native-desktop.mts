/**
 * Actual Desktop + native GetTok joined scenario. PostgreSQL, Redis, GetTok and
 * the payment SDK fixture must be siblings in this command's process tree.
 * Nothing here creates native grants/keys or changes usage/billing records.
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';

import { startMockUpstream } from './gateway-provider/mockUpstream.ts';
import {
  assertSharedStatus,
  authorizeDesktop,
  openSubscriptionCard,
} from './gettok-native/browserFlow.mts';
import {
  expectAllowanceRefusal,
  expectCompletedDelivery,
  expectExhaustedPeriod,
} from './gettok-native/exhaustionProof.mts';
import {
  observeNativeControlPlane,
  observeNativeLifecycle,
} from './gettok-native/runtimeDiagnostic.mts';
import {
  assertNoSecretFields,
  assertQualifiedRequests,
  assertSecureCustody,
  captureActualOpenCodeRuntime,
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
  exhaustionMember,
  launchOwnedTeam,
  managedMember,
  ordinaryMember,
  prepareTeamThroughUi,
} from './gettok-native/teamFlow.mts';
import { stopTeamWithEvidence } from './gettok-native/teamStop.mts';
import {
  assertRetainedSourcePartitions,
  assertSourcePartitions,
  expectBucket,
  expectOrdinaryRun,
} from './gettok-native/usageProof.mts';

async function run(): Promise<void> {
  const fixture = await loadFixture();
  const desktop = await createDesktopFixture(fixture);
  const team = `native-gettok-${Date.now().toString(36)}`;
  const day = new Date().toISOString().slice(0, 10);
  let teamNeedsCleanup = false;
  let upstream: Awaited<ReturnType<typeof startMockUpstream>> | undefined;
  const completed: string[] = [];
  let stage = 'upstream-listener';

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
    const ordinaryCredential = randomBytes(32).toString('hex');
    const ordinaryFingerprint = createHash('sha256')
      .update(`Bearer ${ordinaryCredential}`)
      .digest('hex')
      .slice(0, 12);
    stage = 'ordinary-runtime-fixture';
    await configureOrdinaryRuntime(desktop, fixture, upstream.baseUrl, ordinaryCredential);
    stage = 'desktop-start';
    await desktop.start();
    stage = 'opencode-install';
    const nativeRuntime = await installActualOpenCode(desktop);
    stage = 'browser-authorization';
    await authorizeDesktop(desktop, fixture);
    stage = 'native-status';
    const originalPaidStatus = await nativeSnapshot(desktop.page);
    stage = 'shared-status';
    await assertSharedStatus(desktop);
    completed.push('actual-browser-pkce-and-shared-status');
    stage = 'joined-scenario';

    const owned = await prepareTeamThroughUi(desktop, fixture, team);
    assertNoSecretFields(owned);
    const lead = owned.find((binding) => binding.memberName === 'team-lead');
    const member = owned.find((binding) => binding.memberName === managedMember);
    const exhaustionBinding = owned.find((binding) => binding.memberName === exhaustionMember);
    assert(lead?.managed && member?.managed && exhaustionBinding?.managed);
    const identity = await assertSecureCustody(desktop);
    completed.push('gettok-first-lead-two-managed-teammates-and-ordinary-runtime');

    stage = 'saved-team-first-launch';
    // An accepted partial launch can fail before launchOwnedTeam returns.
    // Retain ordinary team cleanup for every attempt on this owned fixture.
    teamNeedsCleanup = true;
    const executionTeam = await launchOwnedTeam(desktop, team, 'saved-draft');
    stage = 'native-lead-send';
    await sendTurn(
      desktop,
      executionTeam,
      'team-lead',
      'Output only this exact token: STRICT_LAUNCH_NATIVE_LEAD'
    );
    stage = 'native-lead-output';
    await expectOutput(desktop, executionTeam, 'team-lead', 'STRICT_LAUNCH_NATIVE_LEAD');
    stage = 'native-lead-request-profile';
    const nativeRequests = upstream.calls.filter(
      (call) => call.expectedResponse === 'STRICT_LAUNCH_NATIVE_LEAD'
    );
    assertQualifiedRequests(nativeRequests, {
      outputTokens: nativeMaximumOutputTokens,
      outputControl: 'max_completion_tokens',
    });
    assert(nativeRequests.every((call) => call.authFingerprint !== ordinaryFingerprint));
    stage = 'ordinary-member-send';
    await sendTurn(
      desktop,
      executionTeam,
      ordinaryMember,
      'Output only this exact token: STRICT_LAUNCH_NATIVE_ORDINARY'
    );
    stage = 'ordinary-member-output';
    await expectOutput(desktop, executionTeam, ordinaryMember, 'STRICT_LAUNCH_NATIVE_ORDINARY');
    stage = 'ordinary-member-request-profile';
    const ordinaryRequests = upstream.calls.filter(
      (call) => call.expectedResponse === 'STRICT_LAUNCH_NATIVE_ORDINARY'
    );
    assertQualifiedRequests(ordinaryRequests, { outputTokens: 8_192 });
    assert(ordinaryRequests.every((call) => call.authFingerprint === ordinaryFingerprint));
    await desktop.evidence('qualified-request-profile.json', {
      runtimeVersion: nativeRuntime.qualifiedVersion,
      nativeGeneration: nativeRuntime.nativeGeneration,
      runtimeEvidence: 'opencode-runtime.json',
      sourcePins: 'source-pins.json',
      maximumOutputTokens: nativeMaximumOutputTokens,
      outputTokenControl: 'max_completion_tokens',
      maximumInputBytes: nativeMaximumInputBytes,
      inputUsdPerToken: '0.001',
      outputUsdPerToken: '0',
      nativeRequests,
    });

    await sendTurn(
      desktop,
      executionTeam,
      managedMember,
      'NATIVE_GETTOK_COST_3. Output only this exact token: STRICT_LAUNCH_NATIVE_COST_THREE'
    );
    await expectOutput(desktop, executionTeam, managedMember, 'STRICT_LAUNCH_NATIVE_COST_THREE');
    stage = 'native-usage-three';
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
      executionTeam,
      managedMember,
      'NATIVE_GETTOK_COST_2. Output only this exact token: STRICT_LAUNCH_NATIVE_COST_TWO'
    );
    await expectOutput(desktop, executionTeam, managedMember, 'STRICT_LAUNCH_NATIVE_COST_TWO');
    stage = 'native-usage-five';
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

    stage = 'native-tool-roundtrip';
    const toolEventStart = upstream.events.length;
    await sendTurn(
      desktop,
      executionTeam,
      managedMember,
      'NATIVE_GETTOK_TOOL_READ. Read the fixture README using the actual read tool, then reply.'
    );
    await poll('actual OpenCode read result returned to native inference', async () => {
      const events = upstream!.events.slice(toolEventStart);
      const issued = events.find((event) => event.kind === 'tool_call');
      return events.some(
        (event) => event.kind === 'tool_result' && event.toolCallId === issued?.toolCallId
      );
    });
    await expectOutput(desktop, executionTeam, managedMember, 'NATIVE_TOOL_RESULT_OK');
    completed.push('actual-read-tool-and-response-fidelity');
    stage = 'usage-source-partitions';
    await assertSourcePartitions(desktop, team, executionTeam, second, ordinaryMember);
    stage = 'stop-team-before-detach';
    await stopTeamWithEvidence(desktop, team, 'native-stop-before-detach.json');
    teamNeedsCleanup = false;
    stage = 'detach-paid-member';
    await detachPaidMemberThroughUi(desktop, fixture, team, (step) => {
      stage = `detach-paid-member:${step}`;
    });
    stage = 'retained-history-after-detach';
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

    stage = 'desktop-stop-before-restart';
    await desktop.stop();
    stage = 'desktop-restart';
    await desktop.start();
    stage = 'runtime-selection-after-restart';
    const restartedRuntime = await captureActualOpenCodeRuntime(desktop);
    assert.deepEqual(
      {
        version: restartedRuntime.qualifiedVersion,
        nativeGeneration: restartedRuntime.nativeGeneration,
        binarySha256: restartedRuntime.binarySha256,
        manifestSha256: restartedRuntime.manifestSha256,
        host: restartedRuntime.host,
      },
      {
        version: nativeRuntime.qualifiedVersion,
        nativeGeneration: nativeRuntime.nativeGeneration,
        binarySha256: nativeRuntime.binarySha256,
        manifestSha256: nativeRuntime.manifestSha256,
        host: nativeRuntime.host,
      },
      'Cold restart must retain the qualified native and Host installation'
    );
    await desktop.evidence('opencode-runtime-after-restart.json', restartedRuntime);
    stage = 'restore-native-connection';
    await poll('restart decrypts and refreshes the existing native connection', async () => {
      const state = await nativeSnapshot(desktop.page);
      return state.phase === 'connected' && state.accountId === fixture.userId && !state.stale;
    });
    stage = 'joined-scenario';
    assert.deepEqual(
      await assertSecureCustody(desktop),
      identity,
      'Restart must reuse the same durable installation and grant'
    );
    stage = 'verify-retained-history-after-restart';
    const afterRestart = await bindings(desktop.page, team);
    assert(afterRestart.some((binding) => binding.managed?.bindingId === lead.managed!.bindingId));
    assert(!afterRestart.some((binding) => binding.memberName === managedMember));
    assert(afterRestart.some((binding) => binding.memberName === exhaustionMember));
    assert.equal(
      (await expectBucket(desktop, team, member.gatewayUsageRef, fixture.modelId, 5, day)).id,
      second.id
    );
    const ordinaryStart = Date.now();
    stage = 'restart-team-launch';
    teamNeedsCleanup = true;
    assert.equal(
      await launchOwnedTeam(desktop, team, 'existing-team'),
      executionTeam,
      'Relaunch must reuse the same owned project execution context'
    );
    stage = 'joined-scenario';
    await sendTurn(
      desktop,
      executionTeam,
      managedMember,
      'Output only this exact token: STRICT_LAUNCH_NATIVE_DETACHED'
    );
    await expectOutput(desktop, executionTeam, managedMember, 'STRICT_LAUNCH_NATIVE_DETACHED');
    const detachedRequests = upstream.calls.filter(
      (call) => call.expectedResponse === 'STRICT_LAUNCH_NATIVE_DETACHED'
    );
    assertQualifiedRequests(detachedRequests, { outputTokens: 8_192 });
    assert(
      detachedRequests.every((call) => call.authFingerprint === ordinaryFingerprint),
      'The detached turn must actually use the ordinary credential on the wire'
    );
    await desktop.evidence('same-runtime-ordinary-relaunch.json', {
      run: await expectOrdinaryRun(desktop, executionTeam, managedMember, ordinaryStart),
      requests: detachedRequests,
      expectedAuthFingerprint: ordinaryFingerprint,
    });
    await sendTurn(
      desktop,
      executionTeam,
      'team-lead',
      'Output only this exact token: STRICT_LAUNCH_NATIVE_RESTART'
    );
    await expectOutput(desktop, executionTeam, 'team-lead', 'STRICT_LAUNCH_NATIVE_RESTART');
    completed.push('real-secure-restart-and-next-ordinary-runtime-launch');

    stage = 'native-runtime-cancellation';
    const holdEventStart = upstream.events.length;
    const held = sendTurn(
      desktop,
      executionTeam,
      'team-lead',
      'NATIVE_GETTOK_HOLD. Wait for the fixture response.'
    ).catch(() => undefined);
    const heldRequest = await poll('cancellable request reached actual upstream', async () =>
      upstream!.events.slice(holdEventStart).find((event) => event.kind === 'hold_started')
    );
    assert(
      upstream.heldRequestIds.includes(heldRequest.requestId),
      'The exact held request must still be pending when team stop is requested'
    );
    const cancellationEventStart = upstream.events.length;
    const stopRequestedAt = new Date().toISOString();
    stage = 'stop-team-after-cancellation';
    await stopTeamWithEvidence(desktop, team, 'native-stop-after-cancellation.json');
    teamNeedsCleanup = false;
    await held;
    const cancelled = await poll('actual runtime stop propagates upstream cancellation', async () =>
      upstream!.events
        .slice(cancellationEventStart)
        .find((event) => event.kind === 'cancelled' && event.requestId === heldRequest.requestId)
    );
    await desktop.evidence('native-runtime-cancellation.json', {
      heldRequest,
      stopRequestedAt,
      cancelled,
    });
    completed.push('actual-runtime-cancellation');

    stage = 'exhaustion-team-launch';
    teamNeedsCleanup = true;
    assert.equal(
      await launchOwnedTeam(desktop, team, 'existing-team'),
      executionTeam,
      'Relaunch must reuse the same owned project execution context'
    );
    stage = 'joined-scenario';
    stage = 'exhaustion-native-turn';
    const costFiveTurn = await sendTurn(
      desktop,
      executionTeam,
      'team-lead',
      'NATIVE_GETTOK_COST_5. Output only this exact token: STRICT_LAUNCH_NATIVE_COST_FIVE'
    );
    await expectOutput(desktop, executionTeam, 'team-lead', 'STRICT_LAUNCH_NATIVE_COST_FIVE');
    assert(costFiveTurn.messageId, 'The $5 lead turn must retain its delivery identity');
    await expectCompletedDelivery(desktop, executionTeam, costFiveTurn.messageId);
    await desktop.evidence(
      'native-exhausted-original-period.json',
      await expectExhaustedPeriod(desktop, originalPaidStatus)
    );
    stage = 'exhaustion-refusal';
    const refusal = await expectAllowanceRefusal(
      desktop,
      executionTeam,
      exhaustionMember,
      () => upstream!.calls.length
    );
    // Compare active mixed-source runs before stopping them. An ordinary launch
    // with no usage events is not guaranteed to remain in the discovery ledger.
    stage = 'final-active-usage-source-partitions';
    await assertSourcePartitions(
      desktop,
      team,
      executionTeam,
      second,
      ordinaryMember,
      '-after-refusal'
    );
    stage = 'stop-team-after-exhaustion';
    await stopTeamWithEvidence(desktop, team, 'native-stop-after-exhaustion.json');
    teamNeedsCleanup = false;
    assert.equal(upstream.calls.length, refusal.callsBefore);
    stage = 'retained-history-after-exhaustion';
    assert.equal(
      (await expectBucket(desktop, team, member.gatewayUsageRef, fixture.modelId, 5, day)).id,
      second.id,
      'Exhaustion must retain the retired teammate source without rewriting its cost'
    );
    // The canceled lead request may keep its analytics range incomplete. Fresh
    // paid-period status and the parent's native SQL witness prove settled cost 10.
    completed.push('actual-paid-period-exhaustion-and-explicit-runtime-refusal');
    stage = 'final-retained-usage-source-partitions';
    await assertRetainedSourcePartitions(desktop, team, second, lead.gatewayUsageRef, day);
    stage = 'shared-status';
    await assertSharedStatus(desktop);
    stage = 'native-disconnect';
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
    stage = 'retained-history-after-disconnect';
    assert.equal(
      (await expectBucket(desktop, team, member.gatewayUsageRef, fixture.modelId, 5, day)).id,
      second.id,
      'Disconnect must retain settled history even when a new analytics read is unavailable'
    );
    completed.push('acknowledged-disconnect-retains-history');
    stage = 'final-request-profile';
    assertQualifiedRequests(upstream.calls);
    assertQualifiedRequests(
      upstream.calls.filter((call) => call.authFingerprint !== ordinaryFingerprint),
      { outputControl: 'max_completion_tokens' }
    );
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
      stage,
      completed,
      error: 'NATIVE_GETTOK_JOINED_SCENARIO_FAILED',
      ...(upstream
        ? {
            upstreamObservation: 'before-cleanup',
            actualUpstreamCalls: upstream.calls,
            actualRuntimeEvents: upstream.events,
          }
        : {}),
    });
    await desktop.evidence('runtime-control-plane-after-failure.json', {
      phase: 'before-desktop-stop',
      observation: await observeNativeControlPlane(desktop.dirs.data).catch(() => ({
        phase: 'observer_failed',
      })),
    });
    await desktop.evidence('runtime-lifecycle-after-failure.json', {
      phase: 'before-desktop-stop',
      observation: await observeNativeLifecycle(desktop.dirs.data),
    });
    console.error(
      `Native GetTok joined Desktop scenario failed. Evidence: ${desktop.dirs.evidence}`
    );
    process.exitCode = 1;
  } finally {
    try {
      if (teamNeedsCleanup)
        await poll(
          'owned team cleanup',
          async () => {
            await invoke(desktop.page, 'teams', 'stop', team);
            return true;
          },
          30_000
        ).catch(() => undefined);
    } finally {
      // A failed Desktop log write must not strand the owned upstream listener.
      try {
        await desktop.stop();
      } finally {
        await upstream?.close();
        if (upstream)
          await desktop.evidence('upstream-observations.json', {
            upstreamObservation: 'after-upstream-close',
            actualUpstreamCalls: upstream.calls,
            actualRuntimeEvents: upstream.events,
          });
      }
    }
  }
}

await run().catch(() => {
  console.error('Native GetTok joined scenario setup or cleanup failed.');
  process.exitCode = 1;
});
