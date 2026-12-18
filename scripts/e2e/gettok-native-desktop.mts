/**
 * Actual Desktop + native GetTok joined scenario. PostgreSQL, Redis, GetTok and
 * the payment SDK fixture must be siblings in this command's process tree.
 * Nothing here creates native grants/keys or changes usage/billing records.
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';

import { startMockUpstream } from './gateway-provider/mockUpstream.ts';
import { retainDiagnosticEvidence } from './gettok-native/diagnosticEvidence.mts';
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
  captureOriginalHostProbeDiagnostics,
  captureOriginalModelProbeReceipts,
} from './gettok-native/runtimeDiagnostic.mts';
import {
  exerciseLiveMembership,
  startLiveMembershipClaude,
} from './gettok-native/liveMembership.mts';
import {
  allowNativeReadThroughSheet,
  assertFinalNativeUpstreamObservation,
  assertNoSecretFields,
  assertQualifiedRequests,
  assertSecureCustody,
  captureActualOpenCodeRuntime,
  expectOutput,
  expectManagedNativeRestartHold,
  expectRecipientRetirement,
  installActualOpenCode,
  nativeMaximumInputBytes,
  nativeMaximumOutputTokens,
  nativeCancellationWitness,
  sendTurn,
  type NativeUpstreamObservation,
} from './gettok-native/runtimeProof.mts';
import {
  createDesktopFixture,
  finishNativeJourney,
  HOST_READ_POLL_PAUSE_MS,
  invoke,
  invokeBounded,
  loadFixture,
  nativeSnapshot,
  poll,
  POLL_TIMEOUT_MS,
  withDeadline,
} from './gettok-native/support.mts';
import {
  addSavedManagedMemberThroughUi,
  assertColdSavedTeam,
  bindings,
  configureOrdinaryRuntime,
  detachPaidMemberThroughUi,
  exhaustionMember,
  launchOwnedTeam,
  managedMember,
  ordinaryMember,
  prepareTeamThroughUi,
  removeManagedMemberThroughUi,
} from './gettok-native/teamFlow.mts';
import { stopTeamWithEvidence } from './gettok-native/teamStop.mts';
import {
  assertRetainedSourcePartitions,
  assertSourcePartitions,
  accountingDays,
  expectPaidCharge,
  expectPaidHistory,
  expectOrdinaryRun,
} from './gettok-native/usageProof.mts';
import { parseHostTeamSelectionKey } from '../../src/features/agent-backend/contracts/teamSelection.ts';

import type {
  BackendOperationResult,
  BackendRuntimeSnapshot,
} from '../../src/features/agent-backend/contracts/operations.ts';
import type { BackendRosterConfiguration } from '../../src/features/agent-backend/contracts/roster.ts';
import type { TeamAgentRuntimeSnapshot, TeamCreateRequest } from '../../src/shared/types/team.ts';

async function run(): Promise<void> {
  const fixture = await loadFixture();
  const desktop = await createDesktopFixture(fixture);
  const authoredTeam = `native-gettok-${Date.now().toString(36)}`;
  let team = authoredTeam;
  let teamNeedsCleanup = false;
  let upstream: Awaited<ReturnType<typeof startMockUpstream>> | undefined;
  let claude: Awaited<ReturnType<typeof startLiveMembershipClaude>> | undefined;
  const completed: string[] = [];
  let stage = 'upstream-listener';
  let timedStage: { name: string; startedAt: number } | undefined;
  const beginTimedStage = (name: string): void => {
    stage = name;
    timedStage = { name, startedAt: performance.now() };
  };
  let pendingPass:
    | {
        team: string;
        completed: string[];
        upstreamArrivalCount: number;
        actualUpstreamCalls: Awaited<ReturnType<typeof startMockUpstream>>['calls'];
        actualRuntimeEvents: Awaited<ReturnType<typeof startMockUpstream>>['events'];
      }
    | undefined;
  let qualifyFinalObservation: ((observation: NativeUpstreamObservation) => void) | undefined;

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
    // Public synthetic credential from nativeJoinedSeed in the pinned GetTok server fixture.
    const managedFingerprint = createHash('sha256')
      .update('Bearer synthetic-upstream-never-valid')
      .digest('hex')
      .slice(0, 12);
    stage = 'ordinary-runtime-fixture';
    await configureOrdinaryRuntime(desktop, fixture, upstream.baseUrl, ordinaryCredential);
    stage = 'ordinary-claude-runtime-fixture';
    claude = await startLiveMembershipClaude(desktop);
    stage = 'desktop-start';
    await desktop.start();
    stage = 'opencode-install';
    const nativeRuntime = await installActualOpenCode(desktop);
    stage = 'browser-authorization';
    await authorizeDesktop(desktop, fixture);
    stage = 'native-status';
    const originalPaidStatus = await withDeadline('initial native status', () =>
      nativeSnapshot(desktop.page)
    );
    stage = 'shared-status';
    await assertSharedStatus(desktop);
    completed.push('actual-browser-pkce-and-shared-status');
    stage = 'joined-scenario';

    const savedOnlyCalls = upstream.arrivalCount;
    const owner = await prepareTeamThroughUi(desktop, fixture, authoredTeam, (phase) => {
      beginTimedStage(`saved-team-${phase}`);
    });
    team = owner.selection;
    const owned = owner.bindings;
    assertNoSecretFields(owned);
    const lead = owned.find((binding) => binding.memberName === 'team-lead');
    const member = owned.find((binding) => binding.memberName === managedMember);
    const exhaustionBinding = owned.find((binding) => binding.memberName === exhaustionMember);
    assert(lead?.managed && member?.managed && exhaustionBinding?.managed);
    stage = 'saved-team-secure-custody';
    const identity = await assertSecureCustody(desktop);
    completed.push('gettok-first-lead-two-managed-teammates-and-ordinary-runtime');

    stage = 'saved-only-desktop-restart';
    await desktop.stop();
    await desktop.start();
    await poll('saved-only restart restores the native connection', async () => {
      const state = await nativeSnapshot(desktop.page);
      return state.phase === 'connected' && state.accountId === fixture.userId && !state.stale;
    });
    assert.deepEqual(await assertSecureCustody(desktop), identity);
    await assertColdSavedTeam(desktop, owner);
    assert.equal(
      upstream.arrivalCount,
      savedOnlyCalls,
      'Saved-only creation and restart must not dispatch inference'
    );
    completed.push('saved-only-cold-reopen-retains-exact-funding-without-inference');

    beginTimedStage('main-managed-saved-add-cancel-read-original');
    // The existing Host refuses live roster changes with an OpenCode lead.
    // Exercise the supported saved-team editor; do not bypass that admission policy.
    const originalBindings = await bindings(desktop.page, team);
    const sourceIdentity = (binding: (typeof originalBindings)[number]) =>
      JSON.stringify([binding.memberName, binding.gatewayUsageRef, binding.boundAt]);
    const originalSources = originalBindings.map(sourceIdentity).sort();
    const canceledName = 'canceled-draft';
    const callsBeforeCancel = upstream.arrivalCount;
    const canceledReceipt = await addSavedManagedMemberThroughUi(
      desktop,
      fixture,
      team,
      canceledName,
      true,
      (phase) => beginTimedStage(`main-managed-saved-add-cancel-${phase}`)
    );
    beginTimedStage('main-managed-saved-add-cancel-wait-unbound');
    await poll(
      'cancel retires only its provisional managed receipt',
      async () =>
        !(await bindings(desktop.page, team)).some(
          (binding) => binding.memberName === canceledName
        ),
      POLL_TIMEOUT_MS,
      HOST_READ_POLL_PAUSE_MS
    );
    beginTimedStage('main-managed-saved-add-cancel-retirement');
    await expectRecipientRetirement(desktop, canceledReceipt);
    beginTimedStage('main-managed-saved-add-cancel-verify-original');
    assert.deepEqual(
      (await bindings(desktop.page, team)).map(sourceIdentity).sort(),
      originalSources
    );
    assert.equal(upstream.arrivalCount, callsBeforeCancel);
    await assertColdSavedTeam(desktop, owner);

    const addedName = 'saved-added';
    const addedReceipt = await addSavedManagedMemberThroughUi(
      desktop,
      fixture,
      team,
      addedName,
      false,
      (phase) => beginTimedStage(`main-managed-saved-add-${phase}`)
    );
    beginTimedStage('main-managed-saved-add-verify-persisted');
    assert(addedReceipt.managed && addedReceipt.managedModelRoute);
    assert(
      !originalBindings.some((binding) => binding.managed?.keyId === addedReceipt.managed?.keyId)
    );
    const afterAddBindings = await bindings(desktop.page, team);
    assert.deepEqual(
      afterAddBindings
        .filter((binding) => binding.memberName !== addedName)
        .map(sourceIdentity)
        .sort(),
      originalSources
    );
    const savedAddedReceipt = afterAddBindings.find((binding) => binding.memberName === addedName);
    assert(savedAddedReceipt);
    assert.equal(sourceIdentity(savedAddedReceipt), sourceIdentity(addedReceipt));
    const addedSaved = await invokeBounded<TeamCreateRequest | null>(
      desktop.page,
      'teams',
      'getSavedRequest',
      team
    );
    assert.equal(
      addedSaved?.members.find((entry) => entry.name === addedName)?.model,
      addedReceipt.managedModelRoute
    );
    assert(!addedSaved?.members.some((entry) => entry.name === canceledName));
    assert.equal(
      upstream.arrivalCount,
      callsBeforeCancel,
      'Saved additions must not dispatch inference'
    );
    completed.push('main-managed-saved-add-and-cancel');

    await exerciseLiveMembership(
      desktop,
      fixture,
      team,
      upstream,
      managedFingerprint,
      claude,
      (phase) => {
        beginTimedStage(`main-managed-live-${phase}`);
      }
    );
    completed.push('main-managed-live-add-cancel-remove-with-original-ordinary-peers');

    stage = 'saved-team-first-launch';
    // An accepted partial launch can fail before launchOwnedTeam returns.
    // Retain ordinary team cleanup for every attempt on this owned fixture.
    teamNeedsCleanup = true;
    const executionTeam = await launchOwnedTeam(desktop, team, 'saved-draft');
    await captureOriginalHostProbeDiagnostics(desktop, 'after-first-readiness');
    stage = 'native-lead-send';
    const leadTurn = await sendTurn(
      desktop,
      executionTeam,
      'team-lead',
      'Output only this exact token: STRICT_LAUNCH_NATIVE_LEAD'
    );
    stage = 'native-lead-output';
    await expectOutput(
      desktop,
      executionTeam,
      'team-lead',
      'STRICT_LAUNCH_NATIVE_LEAD',
      leadTurn.messageId
    );
    stage = 'native-lead-request-profile';
    const nativeRequests = upstream.calls.filter(
      (call) => call.expectedResponse === 'STRICT_LAUNCH_NATIVE_LEAD'
    );
    assertQualifiedRequests(nativeRequests, {
      outputTokens: nativeMaximumOutputTokens,
      outputControl: 'max_completion_tokens',
      authFingerprint: managedFingerprint,
    });
    assert(nativeRequests.every((call) => call.authFingerprint !== ordinaryFingerprint));
    stage = 'ordinary-member-send';
    const ordinaryTurn = await sendTurn(
      desktop,
      executionTeam,
      ordinaryMember,
      'Output only this exact token: STRICT_LAUNCH_NATIVE_ORDINARY'
    );
    stage = 'ordinary-member-output';
    await expectOutput(
      desktop,
      executionTeam,
      ordinaryMember,
      'STRICT_LAUNCH_NATIVE_ORDINARY',
      ordinaryTurn.messageId
    );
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

    stage = 'native-managed-restart-hold';
    await expectManagedNativeRestartHold(
      desktop,
      team,
      executionTeam,
      managedMember,
      upstream,
      managedFingerprint
    );
    completed.push('native-managed-restart-held-with-original-runtime-retained');

    stage = 'main-managed-added-runtime';
    const runtimeSnapshot = () =>
      invoke<TeamAgentRuntimeSnapshot>(desktop.page, 'teams', 'getTeamAgentRuntime', executionTeam);
    const liveAdded = await poll('actual Main-managed Host participant becomes ready', async () => {
      const snapshot = await runtimeSnapshot();
      const added = snapshot.members[addedName];
      return added?.alive &&
        added.runtimeGeneration &&
        added.runtimeModel === addedReceipt.managedModelRoute
        ? snapshot
        : false;
    });
    for (const name of ['team-lead', managedMember, ordinaryMember])
      assert(liveAdded.members[name]?.alive && liveAdded.members[name]?.runtimeGeneration);
    assert(!liveAdded.members[canceledName], 'Canceled enrollment must not allocate a runtime');
    const handle = { handleId: parseHostTeamSelectionKey(executionTeam) };
    const roster = await invokeBounded<BackendOperationResult>(
      desktop.page,
      'agentBackend',
      'invoke',
      {
        handle,
        commandId: randomUUID(),
        operation: 'team.roster.read',
        payload: {},
      }
    );
    assert(roster.ok && roster.value && 'removedMembers' in roster.value);
    const addedMember = (roster.value as BackendRosterConfiguration).members.find(
      (member) => member.name === addedName
    );
    const addedRuntime = liveAdded.members[addedName];
    assert(addedMember && addedRuntime?.runtimeGeneration);
    const generation = addedRuntime.runtimeGeneration;
    const liveToken = 'STRICT_LAUNCH_NATIVE_ADDED_MEMBER';
    const addedTurn = await sendTurn(
      desktop,
      executionTeam,
      addedName,
      `Output only this exact token: ${liveToken}`
    );
    await expectOutput(desktop, executionTeam, addedName, liveToken, addedTurn.messageId);
    assertQualifiedRequests(
      upstream.calls.filter((call) => call.expectedResponse === liveToken),
      {
        outputTokens: nativeMaximumOutputTokens,
        outputControl: 'max_completion_tokens',
        authFingerprint: managedFingerprint,
      }
    );
    completed.push('actual-main-managed-saved-add-dispatch');
    stage = 'joined-scenario';

    const costThreeStartedAt = Date.now();
    const costThreeTurn = await sendTurn(
      desktop,
      executionTeam,
      managedMember,
      'NATIVE_GETTOK_COST_3. Output only this exact token: STRICT_LAUNCH_NATIVE_COST_THREE'
    );
    await expectOutput(
      desktop,
      executionTeam,
      managedMember,
      'STRICT_LAUNCH_NATIVE_COST_THREE',
      costThreeTurn.messageId
    );
    stage = 'native-usage-three';
    const firstPaid = await expectPaidCharge(
      desktop,
      owner,
      member.gatewayUsageRef,
      fixture.modelId,
      [],
      3,
      accountingDays(costThreeStartedAt, Date.now()),
      managedMember
    );
    const first = firstPaid[0];
    assert(first);
    const costTwoStartedAt = Date.now();
    const costTwoTurn = await sendTurn(
      desktop,
      executionTeam,
      managedMember,
      'NATIVE_GETTOK_COST_2. Output only this exact token: STRICT_LAUNCH_NATIVE_COST_TWO'
    );
    await expectOutput(
      desktop,
      executionTeam,
      managedMember,
      'STRICT_LAUNCH_NATIVE_COST_TWO',
      costTwoTurn.messageId
    );
    stage = 'native-usage-five';
    const paid = await expectPaidCharge(
      desktop,
      owner,
      member.gatewayUsageRef,
      fixture.modelId,
      firstPaid,
      2,
      accountingDays(costTwoStartedAt, Date.now()),
      managedMember
    );
    assert.equal(
      paid.reduce((sum, event) => sum + event.cost.billableUsd, 0),
      5
    );
    const second = paid[paid.length - 1];
    assert(second);
    if (first.gatewayDay === second.gatewayDay) {
      assert.equal(first.id, second.id, 'A cumulative read must replace the same exact bucket');
      assert.equal(second.cost.billableUsd - first.cost.billableUsd, 2);
    } else {
      assert.notEqual(first.id, second.id, 'Different UTC accounting days retain distinct buckets');
      assert.equal(second.cost.billableUsd, 2);
      await expectPaidHistory(desktop, owner, firstPaid, managedMember);
    }
    await desktop.evidence('native-authoritative-three-to-five.json', { first, second, paid });
    completed.push('actual-lead-and-teammate-dispatch-and-cumulative-three-to-five');

    stage = 'native-tool-roundtrip';
    const toolEventStart = upstream.events.length;
    const toolTurn = await sendTurn(
      desktop,
      executionTeam,
      managedMember,
      'NATIVE_GETTOK_TOOL_READ. Read the fixture README using the actual read tool, then reply.'
    );
    // Project launches keep manual approvals: the operator allows this one read.
    await allowNativeReadThroughSheet(
      desktop,
      managedMember,
      path.join(desktop.dirs.sandbox, 'README.md')
    );
    await poll('actual OpenCode read result returned to native inference', async () => {
      const events = upstream!.events.slice(toolEventStart);
      const issued = events.find((event) => event.kind === 'tool_call');
      return events.some(
        (event) => event.kind === 'tool_result' && event.toolCallId === issued?.toolCallId
      );
    });
    await expectOutput(
      desktop,
      executionTeam,
      managedMember,
      'NATIVE_TOOL_RESULT_OK',
      toolTurn.messageId
    );
    completed.push('actual-read-tool-and-response-fidelity');
    stage = 'usage-source-partitions';
    await assertSourcePartitions(desktop, owner, paid, ordinaryMember);
    stage = 'stop-team-before-detach';
    await withDeadline('native team stop command settlement', () =>
      stopTeamWithEvidence(desktop, team, 'native-stop-before-detach.json')
    );
    teamNeedsCleanup = false;
    stage = 'main-managed-stopped-remove';
    await poll('stopped member releases its exact native generation', async () => {
      const result = await invoke<BackendOperationResult>(desktop.page, 'agentBackend', 'invoke', {
        handle,
        commandId: randomUUID(),
        operation: 'runtime.read',
        payload: { memberId: addedMember.memberId, expectedGeneration: generation },
      });
      if (!result.ok || !result.value || !('generation' in result.value)) return false;
      const runtime = result.value as BackendRuntimeSnapshot;
      return (
        runtime.memberId === addedMember.memberId &&
        runtime.generation === generation &&
        runtime.phase === 'closed' &&
        runtime.custody === 'released' &&
        !runtime.attached
      );
    });
    await removeManagedMemberThroughUi(desktop, team, addedName);
    await poll(
      'removed member retires only its exact funding receipt',
      async () =>
        !(await bindings(desktop.page, team)).some((binding) => binding.memberName === addedName)
    );
    await expectRecipientRetirement(desktop, savedAddedReceipt);
    assert.deepEqual(
      (await bindings(desktop.page, team)).map(sourceIdentity).sort(),
      originalSources
    );
    const removedSaved = await invokeBounded<TeamCreateRequest | null>(
      desktop.page,
      'teams',
      'getSavedRequest',
      team
    );
    assert(removedSaved);
    assert(!removedSaved.members.some((entry) => entry.name === addedName));
    await desktop.evidence('main-managed-saved-roster.json', {
      canceledName,
      addedName,
      canceledWithoutRuntime: true,
      addedGeneration: generation,
      exactGenerationReleased: true,
      originalSourcesPreserved: true,
      removalMode: 'after-stop',
    });
    completed.push('actual-main-managed-stopped-remove-with-exact-retirement');
    stage = 'joined-scenario';
    stage = 'detach-paid-member';
    await detachPaidMemberThroughUi(desktop, fixture, team, (step) => {
      stage = `detach-paid-member:${step}`;
    });
    stage = 'retained-history-after-detach';
    await expectPaidHistory(desktop, owner, paid, managedMember);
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
    await expectPaidHistory(desktop, owner, paid, managedMember);
    const ordinaryStart = Date.now();
    stage = 'restart-team-launch';
    teamNeedsCleanup = true;
    assert.equal(
      await launchOwnedTeam(desktop, team, 'existing-team'),
      executionTeam,
      'Relaunch must reuse the same owned project execution context'
    );
    stage = 'joined-scenario';
    const detachedTurn = await sendTurn(
      desktop,
      executionTeam,
      managedMember,
      'Output only this exact token: STRICT_LAUNCH_NATIVE_DETACHED'
    );
    await expectOutput(
      desktop,
      executionTeam,
      managedMember,
      'STRICT_LAUNCH_NATIVE_DETACHED',
      detachedTurn.messageId
    );
    const detachedRequests = upstream.calls.filter(
      (call) => call.expectedResponse === 'STRICT_LAUNCH_NATIVE_DETACHED'
    );
    assertQualifiedRequests(detachedRequests, { outputTokens: 8_192 });
    assert(
      detachedRequests.every((call) => call.authFingerprint === ordinaryFingerprint),
      'The detached turn must actually use the ordinary credential on the wire'
    );
    await desktop.evidence('same-runtime-ordinary-relaunch.json', {
      run: await expectOrdinaryRun(desktop, owner, managedMember, ordinaryStart),
      requests: detachedRequests,
      expectedAuthFingerprint: ordinaryFingerprint,
    });
    const restartedTurn = await sendTurn(
      desktop,
      executionTeam,
      'team-lead',
      'Output only this exact token: STRICT_LAUNCH_NATIVE_RESTART'
    );
    await expectOutput(
      desktop,
      executionTeam,
      'team-lead',
      'STRICT_LAUNCH_NATIVE_RESTART',
      restartedTurn.messageId
    );
    completed.push('real-secure-restart-and-next-ordinary-runtime-launch');

    stage = 'native-runtime-cancellation';
    const holdEventStart = upstream.events.length;
    const heldStartedAt = Date.now();
    const held = sendTurn(
      desktop,
      executionTeam,
      'team-lead',
      'NATIVE_GETTOK_HOLD. Wait for the fixture response.',
      randomUUID(),
      undefined,
      null
    ).catch(() => undefined);
    const heldRequest = await poll('cancellable request reached actual upstream', async () =>
      upstream!.events.slice(holdEventStart).find((event) => event.kind === 'hold_started')
    );
    assert(
      upstream.heldRequestIds.includes(heldRequest.requestId),
      'The exact held request must still be pending when team stop is requested'
    );
    const heldAccountingDays = accountingDays(heldStartedAt, Date.now());
    const cancellationEventStart = upstream.events.length;
    const stopRequestedAt = new Date().toISOString();
    stage = 'stop-team-after-cancellation';
    await withDeadline('native team stop command settlement', () =>
      stopTeamWithEvidence(desktop, team, 'native-stop-after-cancellation.json')
    );
    teamNeedsCleanup = false;
    await withDeadline('held native turn settles after team stop', () => held);
    const cancelled = await poll('actual runtime stop propagates upstream cancellation', async () =>
      nativeCancellationWitness(
        upstream!,
        holdEventStart,
        cancellationEventStart,
        heldRequest.requestId
      )
    );
    teamNeedsCleanup = false;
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
    await expectOutput(
      desktop,
      executionTeam,
      'team-lead',
      'STRICT_LAUNCH_NATIVE_COST_FIVE',
      costFiveTurn.messageId
    );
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
      () => upstream!.arrivalCount,
      fixture.denialWitness,
      exhaustionMember
    );
    stage = 'final-active-usage-source-partitions';
    await assertSourcePartitions(desktop, owner, paid, ordinaryMember, '-after-refusal');
    stage = 'stop-team-after-exhaustion';
    await withDeadline('native team stop command settlement', () =>
      stopTeamWithEvidence(desktop, team, 'native-stop-after-exhaustion.json')
    );
    teamNeedsCleanup = false;
    assert.equal(upstream.arrivalCount, refusal.callsBefore);
    stage = 'retained-history-after-exhaustion';
    await expectPaidHistory(desktop, owner, paid, managedMember);
    // The canceled lead request may keep its analytics range incomplete. Fresh
    // paid-period status and the parent's native SQL witness prove settled cost 10.
    completed.push('actual-paid-period-exhaustion-and-explicit-runtime-refusal');
    stage = 'final-retained-usage-source-partitions';
    await assertRetainedSourcePartitions(
      desktop,
      owner,
      paid,
      lead.gatewayUsageRef,
      heldAccountingDays
    );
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
    await expectPaidHistory(desktop, owner, paid, managedMember);
    completed.push('acknowledged-disconnect-retains-history');
    stage = 'final-request-profile';
    assertQualifiedRequests(upstream.calls);
    assertQualifiedRequests(
      upstream.calls.filter((call) => call.authFingerprint !== ordinaryFingerprint),
      { outputControl: 'max_completion_tokens', authFingerprint: managedFingerprint }
    );
    qualifyFinalObservation = (observation) =>
      assertFinalNativeUpstreamObservation(observation, {
        model: fixture.modelId,
        arrivalCount: refusal.callsBefore,
        ordinaryFingerprint,
        managedFingerprint,
        cancelledRequestIds: cancelled.heldRequests.map((event) => event.requestId),
      });
    pendingPass = {
      team,
      completed: [...completed],
      upstreamArrivalCount: upstream.arrivalCount,
      actualUpstreamCalls: [...upstream.calls],
      actualRuntimeEvents: [...upstream.events],
    };
  } catch (error) {
    process.exitCode = 1;
    // The parent step retains this exact owned path even if diagnostic writes stall.
    console.error(
      `Native GetTok joined Desktop scenario failed. Evidence: ${desktop.dirs.evidence}`
    );
    await retainDiagnosticEvidence(desktop, 'failed.json', () => ({
      passed: false,
      team,
      stage,
      // Diagnostic only: the assertion/timeout text of the failing step, bounded.
      errorText: String((error as Error)?.message ?? error)
        .replace(/\s+/g, ' ')
        .slice(0, 500),
      ...(timedStage?.name === stage
        ? { stageElapsedMs: Math.round(performance.now() - timedStage.startedAt) }
        : {}),
      completed,
      error: 'NATIVE_GETTOK_JOINED_SCENARIO_FAILED',
      failureKind:
        error instanceof assert.AssertionError
          ? 'assertion'
          : error instanceof Error && error.name === 'TimeoutError'
            ? 'timeout'
            : 'operation',
      ...(upstream
        ? {
            upstreamObservation: 'before-cleanup',
            upstreamArrivalCount: upstream.arrivalCount,
            actualUpstreamCalls: upstream.calls,
            actualRuntimeEvents: upstream.events,
          }
        : {}),
    }));
    await retainDiagnosticEvidence(
      desktop,
      'runtime-control-plane-after-failure.json',
      async (_deadline, signal, elapsedDeadline) => ({
        phase: 'before-desktop-stop',
        // Reserve 500ms of the existing capture window for retaining its timeout.
        observation: await observeNativeControlPlane(desktop.dirs.data, 4500, signal, elapsedDeadline).catch(() => ({
          phase: 'observer_failed',
        })),
      })
    );
    await retainDiagnosticEvidence(
      desktop,
      'runtime-lifecycle-after-failure.json',
      async () => ({
        phase: 'before-desktop-stop',
        observation: await observeNativeLifecycle(desktop.dirs.data),
      })
    );
    await captureOriginalModelProbeReceipts(desktop);
    await captureOriginalHostProbeDiagnostics(desktop, 'after-failure');
  } finally {
    const pass = pendingPass;
    let finalObservation: NativeUpstreamObservation | undefined;
    try {
      await finishNativeJourney(
        async () => {
          try {
            if (teamNeedsCleanup)
              await withDeadline(
                'owned team cleanup',
                () => invoke(desktop.page, 'teams', 'stop', team),
                30_000
              ).catch(() => undefined);
          } finally {
            // A failed Desktop log write must not strand the owned upstream listener.
            try {
              await desktop.stop();
            } finally {
              try {
                await upstream?.close();
              } finally {
                await claude?.close();
              }
              if (claude) {
                await desktop.evidence('live-membership-claude-final.json', {
                  observation: 'after-listener-close',
                  observations: claude.oracle.observations,
                  errorCount: claude.errors.length,
                  catalogRequestCount: claude.catalogRequestCount(),
                });
                if (pass) {
                  claude.oracle.assertCompleted();
                  assert.deepEqual(claude.errors, []);
                }
              }
              if (upstream) {
                const observation: NativeUpstreamObservation = {
                  upstreamObservation: 'after-upstream-close',
                  upstreamArrivalCount: upstream.arrivalCount,
                  actualUpstreamCalls: upstream.calls,
                  actualRuntimeEvents: upstream.events,
                  activeHeldRequestIds: upstream.heldRequestIds,
                };
                await desktop.evidence('upstream-observations.json', observation);
                if (pass) {
                  assert(qualifyFinalObservation);
                  qualifyFinalObservation(observation);
                  finalObservation = observation;
                }
              }
            }
          }
        },
        pass
          ? async () => {
              assert(
                finalObservation,
                'A native pass requires the qualified closed-listener observation'
              );
              await desktop.evidence('passed.json', { passed: true, ...pass, ...finalObservation });
              console.log(
                `Native GetTok joined Desktop scenario passed. Evidence: ${desktop.dirs.evidence}`
              );
            }
          : undefined
      );
    } catch (error) {
      if (pass) {
        console.error(
          `Native GetTok joined Desktop scenario failed. Evidence: ${desktop.dirs.evidence}`
        );
        await retainDiagnosticEvidence(desktop, 'failed.json', () => ({
          ...pass,
          passed: false,
          stage: 'teardown-or-pass-publication',
          upstreamObservation: 'before-cleanup',
          error: 'NATIVE_GETTOK_JOINED_SCENARIO_FAILED',
        }));
      }
      throw error;
    }
  }
}

await run().catch(() => {
  console.error('Native GetTok joined scenario setup or cleanup failed.');
  process.exitCode = 1;
});
