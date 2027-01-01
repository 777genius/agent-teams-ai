import { createDesktopDevCustody, type DesktopDevCustody } from './desktop-dev-custody.ts';
import { desktopDevNode, desktopDevEnvironment } from './desktop-dev-node.ts';
import { runDesktopOwnerRoutingContinuation } from './desktop-owner-routing-ui-smoke.ts';
import { prepareDesktopEmulatedManagementFixture, observeDesktopEmulatedManagementCleanup } from './desktop-emulated-management-fixture.ts';
import { runDesktopEmulatedManagementUi } from './desktop-emulated-management-ui.ts';
import { prepareDesktopEmulatedRuntimeFixture, verifyDesktopEmulatedRuntimeFixture, observeDesktopEmulatedRuntimeChildren, observeDesktopEmulatedRuntimeCleanup } from './desktop-emulated-runtime-fixture.ts';
import { runDesktopEmulatedRuntimeUi } from './desktop-emulated-runtime-ui.ts';
import { prepareDesktopEmulatedExtensionsFixture } from './desktop-emulated-extensions-fixture.ts';
import { prepareDesktopEmulatedImportFixture } from './desktop-emulated-import-fixture.ts';
import { runDesktopEmulatedImportUi } from './desktop-emulated-import-ui.ts';
import { prepareDesktopFiniteStoppedImportFixture, produceDesktopFiniteStoppedTeam, runDesktopFiniteStoppedImportUi } from './desktop-finite-stopped-import-ui.ts';
import { restartDesktopEmulatedRuntimeApp } from './desktop-emulated-lifecycle-boundary.ts';
import { verifyDesktopEmulatedLifecycleQuit } from './desktop-emulated-lifecycle-ui.ts';
import { runDesktopScheduleUiProof } from './desktop-schedule-ui-proof.ts';
import type { DesktopOwnerRoutingContinuation } from './desktop-owner-routing-ui-smoke.ts';
import { verifyNativeProcessReadbackSource } from './desktop-native-process-readback.ts';
import { connectCapturedDesktopApp, captureDesktopRendererFailure, restartCapturedDesktopApp, observePackedAppRelaunch, verifyCapturedDesktopBinding, cleanupCapturedDesktopApp } from './desktop-captured-app.ts';
import type { DesktopCdpPort as CdpPort, DesktopCdpLibrary as CdpLibrary } from './desktop-captured-app.ts';
import { observeDesktopStartup, requestObservedDesktopClose, requestDesktopQuitWithObservation } from './startup-passive-observer.ts';
import { runDesktopNativeExtensionsUiSmoke } from './desktop-native-extensions-ui-smoke.ts';
import { isSkillsMetadataRefusal } from './desktop-skills-fixture.ts';
import { readCapturedCandidateElectron } from './candidate-electron.ts';
import { bounded } from './desktop-proof-bounds.ts';
import { runDesktopCodexAccountProof, readDesktopCodexInitialAccount } from './desktop-codex-account-proof.ts';
import { runDesktopActivityUiSmoke, finalizeDesktopActivityReadback } from './desktop-activity-ui-smoke.ts';
import { processFixtureBashCommand } from './desktop-native-process-fixture.ts';
import { qualifyPreparedProcessRegistration } from './desktop-native-process-host.ts';
import { qualifyColdProcessUi } from './desktop-native-process-ui.ts';
import type { prepareControlledProcessFixture } from './desktop-controlled-process-fixture.ts';
import assert from 'node:assert/strict';
import { runDesktopNativeQuitMode, verifyDesktopNativeQuitAfterShutdown, capturePendingDesktopNativeQuit } from './desktop-native-quit-ui-smoke.ts';
import { prepareDesktopMixedNativeFixture, reserveMixedOpenCodeEndpoint } from './desktop-mixed-native-fixture.ts';
import { runDesktopMixedCreateLaunchUiSmoke } from './desktop-mixed-create-launch-ui-smoke.ts';
import { runDesktopLiveMembershipUiSmoke } from './desktop-live-membership-ui-smoke.ts';
import { desktopFiniteV2MembershipSelected, prepareDesktopFiniteMembershipFixture, captureDesktopFiniteMembershipScope, observeDesktopFiniteMembershipCleanup } from './desktop-live-membership-controlled.ts';
import type { DesktopMixedModels } from './desktop-mixed-native-fixture.ts';
import { desktopProofEvidence, captureDesktopProofScope, projectDesktopProofReceiptSummary, verifyDesktopProofInputsAfterCleanup, assertDesktopProofCompleted } from './desktop-proof-evidence.ts';
import { runDesktopNativeReview } from './desktop-native-review-compose.ts';
import { desktopReadbackArtifacts, runDesktopNativeReadback } from './desktop-readback-fixture.ts';
import { assertCapturedDesktopMetadataAbsent, observeDesktopMetadataClose, captureDesktopOpenCodeV2ColdMetadata } from './desktop-opencode-v2-cold-metadata.ts';
import { readDesktopMetadataLineageFailure } from './desktop-opencode-metadata-lineage.ts';
import { prepareDesktopProofFixture, verifyDesktopProofFixtureBeforeSpawn } from './desktop-proof-fixture.ts';
import { desktopProofSources } from './desktop-proof-sources.ts';
import { captureDesktopCodexNativeInputs, captureDesktopCodexAccountInput, captureDesktopSourceHashes, verifyDesktopPackedFreeze, verifyDesktopSourceFreeze } from './desktop-source-freeze.ts';
import { runDesktopHostRoutingProof } from './desktop-host-routing-proof.ts';
import { startDesktopCodexQuestionModel } from './desktop-codex-question-model.ts';
import { prepareDesktopCodexQuestionFixture, prepareDesktopCodexQuestionLaunch, waitDesktopCodexQuestionRenderer } from './desktop-codex-question-fixture.ts';
import { runDesktopCodexQuestionUiSmoke } from './desktop-codex-question-ui-smoke.ts';
import { addDesktopSuggestionEvidence, startDesktopNativeNextPromptMixedModels, prepareDesktopNativeNextPromptMixedFixture } from './desktop-native-next-prompt-mixed-fixture.ts';
import { runDesktopNativeNextPromptMixedUi } from './desktop-native-next-prompt-mixed-ui.ts';
import { prepareDesktopBackendFixture } from './desktop-backend-fixture.ts';
import { runDesktopApprovalUiSmoke } from './desktop-approval-ui-smoke.ts';
import { runDesktopSkillsUiSmoke } from './desktop-skills-ui-smoke.ts';
import { runDesktopOfflineTaskBoardUiSmoke } from './desktop-task-board-cross-team-ui-smoke.ts';
import { prepareDesktopOversizedCommentUiFixture } from './desktop-oversized-comment-ui-smoke.ts';
import { runDesktopComposerUiSmoke } from './desktop-composer-ui-smoke.ts';
import { prepareDesktopProofMode } from './desktop-proof-mode.ts';
import { readDesktopProjectExecutionState } from './desktop-created-project-selection.ts';
import { runDesktopLaunchUiSmoke } from './desktop-launch-ui-smoke.ts';
import { runDesktopCapturedMcpUiProof } from './desktop-opencode-v2-mcp-ui-proof.ts';
import { runDesktopCreateUiSmoke } from './desktop-create-launch-ui-smoke.ts';
import { runDesktopReviewUiSmoke } from './desktop-review-ui-smoke.ts';
import { runDesktopStoppedImportUiSmoke } from './desktop-stopped-import-ui-smoke.ts';
import { produceDesktopDonorSavedTeam } from './desktop-donor-saved-producer.ts';
import { produceDesktopCurrentStoppedTeam } from './desktop-stopped-import-prior-run.ts';
import { runDesktopDonorSavedImportUi } from './desktop-donor-saved-import-ui.ts';
import { startNativeTeamModel } from '../../packages/legacy-agent-host/tests/fixtures/native-claude-team/model.ts';
import type { startCodexModel } from '../../packages/legacy-agent-host/tests/fixtures/native-codex-team/model.ts';
import { spawn, execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  waitForDesktopUiStartup,
  runDesktopTeamUiSmoke,
} from './desktop-team-ui-smoke.ts';
import {
  assertDesktopProofEnvironment,
  assertNoNativeHostChildren,
  assertOwnedCdpListener,
  assertDesktopRuntimePins,
  command,
  groupMembers,
  portOccupied,
  processTable,
  projectDesktopHarnessFailure,
  readOwnedCdpListenerFailure,
  selectedCdpPort,
} from './desktop-backend-observations.ts';
import type { ProcessIdentity } from './desktop-backend-observations.ts';
import {
  captureDesktopNativeStopPresence,
  prepareDesktopNativeStop,
  verifyDesktopNativeStopArtifact,
} from './desktop-native-stop-fixture.ts';
import { runDesktopBackendBridgeProof } from './desktop-backend-bridge-proof.ts';
let questionModel: Awaited<ReturnType<typeof startDesktopCodexQuestionModel>> | undefined;
let suggestionMixedModels: Awaited<ReturnType<typeof startDesktopNativeNextPromptMixedModels>> | undefined;
let mixedModels: DesktopMixedModels | undefined;
let conversationModel: Awaited<ReturnType<typeof startNativeTeamModel>> | undefined;
let codexResumeModel: Awaited<ReturnType<typeof startCodexModel>> | undefined;
let openCodeLifecycleModel: Awaited<ReturnType<typeof prepareDesktopProofMode>>['openCodeLifecycleModel'];
let openCodeReviewModel: Awaited<ReturnType<typeof prepareDesktopProofMode>>['openCodeReviewModel'];
let capturedMcpModel: Awaited<ReturnType<typeof prepareDesktopProofMode>>['capturedMcpModel'];
let controlledProcess: Awaited<ReturnType<typeof prepareControlledProcessFixture>>['controlledProcess'] | undefined;
const object = (value: unknown): Record<string, unknown> => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
};
const tick = () => new Promise<void>((done) => setTimeout(done, 100));
async function main(): Promise<DesktopOwnerRoutingContinuation | undefined> {
  const repo = resolve(import.meta.dirname, '../..');
  const packedRelaunchMode = process.env.LEGACY_DESKTOP_PROOF_MODE === 'packed-app-relaunch-ui';
  const mode = packedRelaunchMode ? 'native-launch-ui' : process.env.LEGACY_DESKTOP_PROOF_MODE ?? 'bridge-diagnostics';
  const codexAccountMode = ['codex-account-read', 'codex-account-auth', 'codex-login-ui'].includes(mode);
  const finiteMembership = desktopFiniteV2MembershipSelected();
  assertDesktopProofEnvironment(mode === 'process-cold-ui' || codexAccountMode || finiteMembership);
  const emulatedOnly = process.env.LEGACY_DESKTOP_EMULATED_ONLY === '1';
  const emulatedManagementMode = ['emulated-management-ui', 'emulated-codex-login-ui'].includes(mode);
  const emulatedRuntimeProvider = ['emulated-codex-runtime-ui', 'emulated-selection-ui', 'emulated-installer-ui'].includes(mode) ? 'codex' : ['emulated-claude-runtime-ui', 'emulated-claude-lifecycle-ui', 'emulated-collaboration-ui', 'emulated-extensions-ui', 'emulated-import-ui', 'emulated-import-lifecycle-ui'].includes(mode) ? 'claude' : mode === 'emulated-opencode-runtime-ui' ? 'opencode' : undefined;
  const emulatedRuntimeMode = emulatedRuntimeProvider !== undefined;
  if (emulatedManagementMode || emulatedRuntimeMode) assert.equal(emulatedOnly, true, 'TEST providers require provider-emulation admission');
  assert.equal(
    await portOccupied(),
    false,
    'Selected CDP port is occupied; refuse without attaching to or stopping another app'
  );
  const quitScenario = process.env.LEGACY_DESKTOP_QUIT_SCENARIO;
  assert.ok(quitScenario === undefined || (mode === 'native-quit-ui' && quitScenario === 'pending-open'), 'explicit TEST Quit scenario');
  const startupDiagnosticMode = mode === 'startup-diagnostic-ui';
  const questionUiMode = mode === 'codex-question-ui';
  const suggestionMixedMode = mode === 'native-next-prompt-mixed-ui';
  const scheduleUiMode = process.env.LEGACY_DESKTOP_SCHEDULE_UI === '1';
  const donorSavedOnly = process.env.LEGACY_DESKTOP_DONOR_SAVED_ONLY === '1';
  if (questionUiMode) questionModel = await startDesktopCodexQuestionModel();
  if (suggestionMixedMode) suggestionMixedModels = await startDesktopNativeNextPromptMixedModels();
  const packedCapturePath = process.env.LEGACY_DESKTOP_PACKED_CAPTURE_PATH;
  const packed = packedCapturePath ? await readCapturedCandidateElectron({ path: packedCapturePath, sha256: process.env.LEGACY_DESKTOP_PACKED_CAPTURE_SHA256! }) : undefined;
  const legacyForkObservation = (row: Record<string, unknown>) => row.executable === 'claude-multimodel';
  const permittedSentinelObservation = (row: Record<string, unknown>) => !legacyForkObservation(row) && ((mode === 'skills-ui' && isSkillsMetadataRefusal(row)) || (!packed ? row.allowed === true : row.executable === 'shell-env' ? row.allowed === true : row.allowed === false && row.argc === 1 && Array.isArray(row.flags) && row.flags.length === 1 && row.flags[0] === '--version'));
  if (packed) assert.ok(mode === 'native-launch-ui' || (process.platform === 'linux' && process.arch === 'x64' && mode === 'process-cold-ui'), 'bounded packed Launch or Linux cold process proof');
  if (packedRelaunchMode) assert.ok(packed, 'automatic app relaunch is an explicit captured packed scope');
  if (scheduleUiMode) assert.ok(mode === 'native-launch-ui' && !packed, 'original source schedule controls');
  if (donorSavedOnly) assert.ok(mode === 'stopped-import-ui' && !packed && !process.env.LEGACY_DESKTOP_STOPPED_IMPORT_LAUNCH, 'one actual donor saved-only scope');
  if (process.env.LEGACY_DESKTOP_OPENCODE_MCP_UI === '1') assert.ok(!packed && !packedRelaunchMode, 'captured MCP uses the existing source Launch scope');
  const { mixedMode, extensionsUiMode, capturedMcpUiMode, capturedMcpModel: selectedCapturedMcpModel, mixedModels: selectedMixedModels, processUiMode, controlledProcessMode, processReadbackMode, processModel, nativeReviewMode, nativeReviewReadbackMode, nativeReviewContinuationMode, readbackMode, reviewUiMode, reviewReadbackMode, legacyImportMode, conversationMode, taskBoardUiMode, approvalUiMode, nativeStopMode, uiMode, launchDialogMode, createConfigMode, model, codexResumeMode, codexResumeModel: selectedCodexResumeModel, openCodeLifecycleMode, openCodeLifecycleModel: selectedOpenCodeModel, openCodeReviewModel: selectedOpenCodeReviewModel } =
    await prepareDesktopProofMode(questionUiMode || suggestionMixedMode || startupDiagnosticMode || emulatedManagementMode || emulatedRuntimeMode ? 'team-ui' : mode, () => fixture.root, () => processFixtureBashCommand(fixture),
      logicalName => readDesktopProjectExecutionState(fixture, logicalName, join(fixture.root, 'workspace')));
  conversationModel = model; mixedModels = selectedMixedModels;
  codexResumeModel = selectedCodexResumeModel;
  openCodeLifecycleModel = selectedOpenCodeModel; openCodeReviewModel = selectedOpenCodeReviewModel;
  capturedMcpModel = selectedCapturedMcpModel;
  const nativeInputs = codexAccountMode ? await captureDesktopCodexAccountInput(process.env.LEGACY_DESKTOP_CODEX_PATH!)
    : !finiteMembership && (mixedMode || codexResumeMode) ? await captureDesktopCodexNativeInputs(process.env.LEGACY_DESKTOP_CODEX_PATH!) : [];
  const pnpm = await realpath(process.env.LEGACY_DESKTOP_PNPM_PATH ?? '/opt/homebrew/bin/pnpm');
  const suggestionFixture = suggestionMixedMode ? await prepareDesktopNativeNextPromptMixedFixture(repo, pnpm, suggestionMixedModels!) : undefined;
  const emulatedManagementFixture = emulatedManagementMode ? await prepareDesktopEmulatedManagementFixture(repo, pnpm, mode === 'emulated-codex-login-ui' ? 'codex-login' : undefined) : undefined;
  const emulatedRuntimeFixture = mode === 'emulated-extensions-ui' ? await prepareDesktopEmulatedExtensionsFixture(repo, pnpm)
    : mode === 'emulated-import-ui' ? await prepareDesktopEmulatedImportFixture(repo, pnpm)
    : mode === 'emulated-import-lifecycle-ui' ? await prepareDesktopFiniteStoppedImportFixture(repo, pnpm)
    : emulatedRuntimeProvider ? await prepareDesktopEmulatedRuntimeFixture(repo, pnpm, emulatedRuntimeProvider, mode === 'emulated-collaboration-ui' ? 'collaboration' : mode === 'emulated-claude-lifecycle-ui' ? 'lifecycle' : mode === 'emulated-selection-ui' ? 'selection' : mode === 'emulated-installer-ui' ? 'installer' : undefined) : undefined;
  const finiteBase = finiteMembership ? await prepareDesktopFiniteMembershipFixture(repo, pnpm) : undefined;
  const baseFixture: Awaited<ReturnType<typeof prepareDesktopProofFixture>> = finiteBase ?? emulatedRuntimeFixture ?? emulatedManagementFixture ?? suggestionFixture ?? (questionUiMode ? await prepareDesktopBackendFixture(repo, {
    seedUiTask: true, pnpmEntry: pnpm, nativeClaude: { path: process.env.LEGACY_DESKTOP_CLAUDE_PATH!,
      sha256: 'ea3ea3c08d2a9634a4651e687fcf900d410c489bce2b00f22bd7352b91ba704f', modelUrl: questionModel!.url },
  }) : await prepareDesktopProofFixture(repo, mode, pnpm, {
    processUiMode, controlledProcessMode, processReadbackMode, nativeReviewMode, nativeReviewReadbackMode, nativeReviewContinuationMode, readbackMode, reviewReadbackMode, reviewUiMode, legacyImportMode, uiMode,
    launchDialogMode, createConfigMode, nativeStopMode, approvalUiMode, codexResumeMode, openCodeLifecycleMode, ...(capturedMcpModel ? { capturedMcpNonce: capturedMcpModel.nonce } : {}), ...(packed ? { candidateRuntime: packed.runtime } : {}), modelUrl: capturedMcpModel?.url ?? openCodeReviewModel?.url ?? openCodeLifecycleModel?.url ?? codexResumeModel?.url ?? conversationModel?.url ?? mixedModels?.claude.url,
  }));
  controlledProcess = baseFixture.controlledProcess;
  const processReadbackSource = processReadbackMode ? await verifyNativeProcessReadbackSource(baseFixture.root, object(JSON.parse(await readFile(join(baseFixture.root, 'desktop-backend-receipt.json'), 'utf8')))) : undefined;
  if (mixedModels) await mixedModels.retainEvidenceAt(baseFixture.root);
  let fixture = questionUiMode ? await prepareDesktopCodexQuestionFixture(baseFixture, { executable: process.env.LEGACY_DESKTOP_CODEX_PATH!, model: questionModel! }) : mixedMode ? await prepareDesktopMixedNativeFixture(baseFixture, {
    models: selectedMixedModels!, codexPath: finiteBase?.finiteInitialPeers.codex.executable.path ?? process.env.LEGACY_DESKTOP_CODEX_PATH!, openCodePath: process.env.LEGACY_DESKTOP_OPENCODE_PATH!,
    ...(finiteBase ? { finiteInitialPeers: finiteBase.finiteInitialPeers } : {}),
    ...(process.env.LEGACY_DESKTOP_OPENCODE_GENERATION === 'v2' ? {
      openCodeV2: { bunPath: process.env.OPENCODE_V2_EMBEDDED_BUN!,
        bunSha256: process.env.OPENCODE_V2_EMBEDDED_BUN_SHA256!,
        engineDirectory: process.env.OPENCODE_V2_EMBEDDED_GRAPH!,
        ...(finiteMembership ? {} : { processCustody: {
          directory: process.env.OPENCODE_V2_EMBEDDED_PROCESS_CUSTODY_DIRECTORY!,
          manifestSha256: process.env.OPENCODE_V2_EMBEDDED_PROCESS_CUSTODY_MANIFEST_SHA256!,
        } }) },
    } : {}),
    openCodeEndpoint: await reserveMixedOpenCodeEndpoint(),
    openCodeManagementEndpoint: await reserveMixedOpenCodeEndpoint(),
  }) : baseFixture;
  const unopenedCrossTeamPolicies = await verifyDesktopProofFixtureBeforeSpawn(fixture, {
    mode, emulatedOnly, emulatedManagementFixture, emulatedRuntimeFixture,
  });
  const oversizedCommentSeed = mode === 'task-board-cross-team-ui'
    ? await prepareDesktopOversizedCommentUiFixture(fixture, fixture.uiSeed!)
    : undefined;
  if (mode === 'task-board-cross-team-ui') assert.ok(oversizedCommentSeed);
  // TEST-only phase timings; OpenCode V2 journeys keep them to explain slow macOS catalog reads.
  if (startupDiagnosticMode || mixedMode || mode === 'native-resume-ui' || mode === 'native-create-ui' || mode === 'task-board-cross-team-ui' || process.env.LEGACY_DESKTOP_OPENCODE_GENERATION === 'v2') Object.assign(fixture.appEnvironment, { LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: '1' });
  const activitySource = baseFixture.activitySource;
  const checkpointUpgrade = baseFixture.claudeCheckpointUpgrade;
  const require = createRequire(import.meta.url);
  if (!packed && (codexAccountMode || questionUiMode || suggestionMixedMode || processUiMode || nativeReviewMode || nativeStopMode || readbackMode || launchDialogMode || createConfigMode || legacyImportMode))
    await verifyDesktopNativeStopArtifact(repo);
  const cdpLibrary = require('../e2e/comment-notification/cdp.mjs') as CdpLibrary;
  assert.equal(typeof cdpLibrary.CdpClient.connect, 'function');
  const pnpmSha256 = await assertDesktopRuntimePins(fixture, pnpm);
  let electron: string;
  if (packed) electron = packed.executable;
  else {
    // Preserve existing dev-only dependency checks; packed runs capture actual output instead.
    const electronPackage = require.resolve('electron/package.json');
    const electronRoot = resolve(electronPackage, '..');
    const electronRelative = (await readFile(join(electronRoot, 'path.txt'), 'utf8')).trim();
    assert.equal(electronRelative, process.platform === 'linux' ? 'electron' : 'Electron.app/Contents/MacOS/Electron');
    electron = await realpath(join(electronRoot, 'dist', electronRelative));
  }
  assert.ok((await stat(electron)).isFile());
  const evidence = await desktopProofEvidence({
    mode,
    fixture,
    pnpm,
    pnpmSha256,
    electron,
    smokePath: import.meta.filename,
    conversationMode,
    nativeStopMode,
    uiMode,
    conversationModel,
    codexResumeModel,
    openCodeLifecycleModel, openCodeReviewModel, capturedMcpModel,
  });
  if (fixture.linuxChildExec) evidence.linuxChildExecInput = fixture.linuxChildExec;
  if (checkpointUpgrade) evidence.claudeCheckpointUpgrade = checkpointUpgrade.proof;
  if (capturedMcpUiMode) evidence.scope = 'Original Launch member MCP policies, selected external server and app-only isolation, actual native permission and tool effect, all-member Stop and saved UI readback; finite localhost inference only';
  if (scheduleUiMode) evidence.scope = 'Original Schedule controls, actual finite Claude and task-first native Bash/MCP, Stop, history and reload; localhost inference only';
  captureDesktopProofScope(evidence, { repo, mode, emulatedOnly,
    emulatedManagementMode: emulatedManagementMode || mode === 'skills-ui', emulatedRuntimeMode,
    unopenedCrossTeamPolicies, finiteMembership });
  if (finiteBase) captureDesktopFiniteMembershipScope(evidence, finiteBase.finiteInitialPeers);
  if (donorSavedOnly) evidence.scope = 'Exact donor UI saves genuine settings/roster, ordinary Quit and absence, then current original import/dialog/reload; zero native business input';
  if (quitScenario === 'pending-open') {
    evidence.scope = 'Actual native provider open pending, zero inputs, guarded existing Quit API and physical cleanup; explicit TEST setup';
    evidence.excluded = (evidence.excluded as string[]).filter(value => value !== 'pending provider-open');
  }
  if (questionUiMode) {
    evidence.scope = 'Actual Codex app-server finite MCP elicitation through original Composer/Question Sheet, accept and deny, canonical reply and original Stop; explicit TEST setup, localhost inference';
    evidence.excluded = ['vendor model/auth qualification', 'ordinary Launch dialog', 'full M06/M07/M08', 'Stage2'];
  }
  if (suggestionMixedMode) addDesktopSuggestionEvidence(evidence, suggestionMixedModels!);
  if (oversizedCommentSeed) evidence.oversizedCommentSeed = oversizedCommentSeed;
  if (packed) {
    evidence.packedCandidate = packed;
    object(evidence.pins).providerArchiveSha256 = packed.runtime.providerArtifacts.find(row => row.name === '@agent-teams/provider-implementations')!.sha256;
  }
  if (packedRelaunchMode) evidence.requestedProofMode = 'packed-app-relaunch-ui';
  if (processReadbackSource) {
    evidence.nativeProcessReadbackSource = processReadbackSource;
    evidence.scope = 'Separate original M19 cold UI continuation only: no model server, native allocation, input, launch or crash replay; original pre-app INCOMPLETE/HOLD retained';
  }
  const selectedSourceHashes = await captureDesktopSourceHashes(repo, desktopProofSources); evidence.selectedSourceHashesBeforeApp = selectedSourceHashes;
  if (nativeInputs.length) evidence.selectedNativeInputHashesBeforeApp = nativeInputs;
  const artifacts = desktopReadbackArtifacts({ readbackMode, nativeReviewContinuationMode, nativeReviewReadbackMode, reviewReadbackMode });
  const receiptPath = join(fixture.root, artifacts.receipt);
  await writeFile(receiptPath, JSON.stringify(evidence, null, 2), { mode: 0o600, flag: 'wx' });
  console.log(JSON.stringify({ phase: 'prepared', receipt: receiptPath }));
  let previousProducerCustody: Pick<DesktopDevCustody, 'assertAbsent'> | undefined;
  if (mode === 'emulated-import-lifecycle-ui' || donorSavedOnly || (legacyImportMode && process.env.LEGACY_DESKTOP_STOPPED_IMPORT_LAUNCH === '1')) {
    try {
      if (mode === 'emulated-import-lifecycle-ui') previousProducerCustody = await produceDesktopFiniteStoppedTeam({ repo, fixture: emulatedRuntimeFixture!, cdpLibrary, electron, evidence });
      else {
        assert.ok(conversationModel);
        if (donorSavedOnly) await produceDesktopDonorSavedTeam({ fixture, model: conversationModel, cdpLibrary, evidence });
        else previousProducerCustody = await produceDesktopCurrentStoppedTeam({ repo, fixture, model: conversationModel, cdpLibrary, evidence });
      }
      await verifyDesktopSourceFreeze(repo, desktopProofSources, selectedSourceHashes, evidence);
    } catch (error) {
      evidence.status = 'INCOMPLETE';
      evidence.failure = error instanceof Error ? error.message.slice(0, 4000) : 'original source producer failed';
      await writeFile(receiptPath, JSON.stringify(evidence, null, 2), { mode: 0o600 });
      throw error;
    }
  }
  if (controlledProcess) {
    evidence.controlledProcessColdUi = controlledProcess.proof;
    await controlledProcess.start();
  }
  await qualifyPreparedProcessRegistration({ enabled: processUiMode && !processReadbackMode, fixture, model: processModel, evidence, receiptPath,
    verifySourceFreeze: () => verifyDesktopSourceFreeze(repo, desktopProofSources, selectedSourceHashes, evidence) });
  const log = createWriteStream(
    join(fixture.root, artifacts.appLog),
    { mode: 0o600 }
  );
  const mcpBuilderEntry = !packed && process.platform === 'linux'
    ? await realpath(join(repo, 'mcp-server/node_modules/tsup/dist/cli-default.js')).catch(() => undefined)
    : undefined;
  const devNode = packed ? undefined : desktopDevNode(process.env.LEGACY_DESKTOP_DEV_NODE);
  const devEnvironment = (selected: typeof fixture) => desktopDevEnvironment(selected.appEnvironment, selected.root, devNode!, selected.packageManager.entry, mode === 'emulated-installer-ui' ? emulatedRuntimeFixture?.emulatedRuntime.installer?.executable ?? assert.fail('captured installer Codex required') : undefined);
  const invocation = packed ? [packed.executable, `--remote-debugging-port=${selectedCdpPort}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] : [devNode!, pnpm, 'dev:mcp', '--remoteDebuggingPort', String(selectedCdpPort), ...(process.platform === 'linux' ? ['--noSandbox'] : [])];
  previousProducerCustody?.assertAbsent();
  let app = spawn(invocation[0]!, invocation.slice(1), {
    cwd: packed ? fixture.root : repo,
    env: packed ? { ...fixture.appEnvironment, NODE_ENV: 'production', PATH: join(fixture.root, 'bin') + ':/usr/bin:/bin' } : devEnvironment(fixture),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let group = app.pid ?? 0;
  const appEpochHandles = [app];
  let spawnError = false;
  app.once('error', () => {
    spawnError = true;
  });
  app.stdout.pipe(log, { end: false });
  app.stderr.pipe(log, { end: false });
  let appIdentity = '', quitRequested = false, custody: DesktopDevCustody | undefined;
  let cdp: CdpPort | undefined, hostPid: number | undefined;
  let finishMixedSettings: (() => Promise<void>) | undefined, disposeMixedReadObservations: (() => void) | undefined;
  const spawnNextDesktopEpoch = (nextFixture: typeof fixture) => {
    if (nextFixture !== fixture) {
      assert.ok(checkpointUpgrade && fixture === checkpointUpgrade.original &&
        nextFixture === checkpointUpgrade.successor);
      fixture = nextFixture;
    }
    app = spawn(invocation[0]!, invocation.slice(1), { cwd: repo, env: packed ? fixture.appEnvironment : devEnvironment(fixture),
      stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    custody = undefined; appEpochHandles.push(app); group = app.pid ?? 0; spawnError = false; appIdentity = '';
    hostPid = undefined; quitRequested = false;
    app.once('error', () => { spawnError = true; });
    app.stdout.pipe(log, { end: false }); app.stderr.pipe(log, { end: false });
    assert.ok(group > 0);
    appIdentity = execFileSync('/bin/ps', ['-p', String(group), '-o', 'lstart=,command='],
      { encoding: 'utf8', timeout: 3000 }).trim();
    custody = packed ? undefined : createDesktopDevCustody({ app, launcherGroup: group, launcherIdentity: appIdentity, repo, devNode: devNode!, port: selectedCdpPort, noSandbox: process.platform === 'linux' });
    return { app, group, identity: appIdentity, invocation, custody, spawnError: () => spawnError };
  };
  const restartSameProfile = async (selection: Pick<Parameters<typeof restartCapturedDesktopApp>[0],
    'model' | 'provider' | 'boundary' | 'createdHandleId' | 'createdProject' | 'afterOriginalSettingsQuit' | 'afterOriginalMembershipQuit'> & { codexSourceSelectionRestart?: typeof restartCapturedDesktopApp }) => {
    assert.ok(cdp && !packed && selection.model);
    return (selection.codexSourceSelectionRestart ?? restartCapturedDesktopApp)({
      app, cdp, group, fixture, repo, mode, evidence, cdpLibrary, custody, ...selection,
      ...(checkpointUpgrade ? { checkpointUpgrade } : {}),
      markQuitRequested: () => { quitRequested = true; },
      adoptRenderer: (next, nextHostPid, nextCustody) => { cdp = next; if (nextCustody) { custody = nextCustody; group = nextCustody.desktopGroup; } if (nextHostPid !== undefined) hostPid = nextHostPid; },
      spawnNext: spawnNextDesktopEpoch,
    });
  };
  const restartEmulatedSameProfile = async () => {
    assert.ok(cdp && !packed && emulatedRuntimeFixture);
    return restartDesktopEmulatedRuntimeApp({ app, cdp, group, custody, fixture: emulatedRuntimeFixture, repo, mode, evidence, cdpLibrary,
      markQuitRequested: () => { quitRequested = true; },
      adoptRenderer: (next, nextHostPid, nextCustody) => { cdp = next; if (nextCustody) { custody = nextCustody; group = nextCustody.desktopGroup; } if (nextHostPid !== undefined) hostPid = nextHostPid; },
      spawnNext: spawnNextDesktopEpoch });
  };
  try {
    assert.ok(group > 0, 'captured invocation has a process identity');
    appIdentity = execFileSync('/bin/ps', ['-p', String(group), '-o', 'lstart=,command='], {
      encoding: 'utf8',
      timeout: 3000,
    }).trim();
    custody = packed ? undefined : createDesktopDevCustody({ app, launcherGroup: group, launcherIdentity: appIdentity, repo, devNode: devNode!, port: selectedCdpPort, noSandbox: process.platform === 'linux' });
    evidence.app = {
      pid: app.pid,
      processGroup: group,
      identity: appIdentity,
      invocation,
    };
    const { cdp: connected, target, startupStarted, startupBudgetMs, group: connectedGroup } = await connectCapturedDesktopApp({ app, group, spawnError: () => spawnError, packed, cdpLibrary, evidence, custody });
    group = connectedGroup; cdp = connected;
    if (emulatedOnly) {
      if (emulatedRuntimeFixture) await observeDesktopEmulatedRuntimeChildren(group, emulatedRuntimeFixture, 'before-first-team-read');
      else assertNoNativeHostChildren(group, fixture, 'before-first-team-read', emulatedManagementFixture?.emulatedManagement);
      object(evidence.emulation).noNativeHostChildrenBeforeUi = true;
    }
    if (startupDiagnosticMode) {
      await observeDesktopStartup(cdp, { root: fixture.root, url: String(target.url), remainingStartupMs: startupBudgetMs - (performance.now() - startupStarted), assertOwnedRenderer: () => assertOwnedCdpListener(group), evidence });
      await requestObservedDesktopClose(cdp, { assertOwnedRenderer: () => assertOwnedCdpListener(group),
        onAttempt: () => { quitRequested = true; }, listenerPresent: () => processTable().some(row => row.pid === evidence.cdpListener),
        evidence, key: 'startupDiagnosticClose' });
      return; // Existing finally retains raw diagnostics and exact captured process cleanup.
    }
    await waitForDesktopUiStartup(cdp, String(target.url), evidence, {
      mode, uiMode, deadline: startupStarted + startupBudgetMs,
      remainingMs: startupBudgetMs - (performance.now() - startupStarted),
      assertOwnedRenderer: () => assertOwnedCdpListener(group),
    });
    if (questionUiMode || suggestionMixedMode)
      await waitDesktopCodexQuestionRenderer(cdp, { url: String(target.url),
        remainingStartupMs: startupBudgetMs - (performance.now() - startupStarted),
        assertOwnedRenderer: () => assertOwnedCdpListener(group), evidence });
    await verifyCapturedDesktopBinding({ cdp, group, mode, fixture, evidence, repo, packed,
      remainingStartupMs: startupBudgetMs - (performance.now() - startupStarted) });
    const coldMetadata = ['native-readback-ui', 'native-quit-readback-ui'].includes(mode)
      ? await captureDesktopOpenCodeV2ColdMetadata(cdp, { root: fixture.root, node: fixture.node, hostEntry: fixture.hostEntry,
        group, evidence, assertOwnedRenderer: () => assertOwnedCdpListener(group) }) : undefined;
    if (coldMetadata) hostPid = coldMetadata.hostPid;
    if (codexAccountMode) await readDesktopCodexInitialAccount(cdp, { evidence, assertOwnedRenderer: () => assertOwnedCdpListener(group) });
    let nativeChildren: ProcessIdentity[] = [];
    if (conversationMode) await runDesktopHostRoutingProof(cdp, fixture, evidence);
    if (questionUiMode) {
      const setup = await prepareDesktopCodexQuestionLaunch({ cdp, fixture, group, evidence, executable: process.env.LEGACY_DESKTOP_CODEX_PATH! });
      nativeChildren = setup.nativeChildren; hostPid = setup.hostPid;
    }
    if (nativeStopMode) {
      const setup = await prepareDesktopNativeStop({
        cdp,
        fixture,
        group,
        evidence,
        executable: openCodeLifecycleMode ? process.env.OPENCODE_V2_EMBEDDED_BUN! : process.env.LEGACY_DESKTOP_CLAUDE_PATH!,
        ...(openCodeLifecycleMode ? { openCode: { model: openCodeLifecycleModel } } : {}),
        manualPermissions: approvalUiMode,
        ...(quitScenario === 'pending-open' ? { returnAt: 'opening' as const } : {}),
      });
      nativeChildren = setup.nativeChildren;
      hostPid = setup.hostPid;
    }
    if (emulatedRuntimeFixture) {
      if (mode === 'emulated-extensions-ui') await runDesktopNativeExtensionsUiSmoke(cdp, {
        root: fixture.root, evidence, assertOwnedRenderer: () => assertOwnedCdpListener(group) });
      else if (mode === 'emulated-import-ui' || mode === 'emulated-import-lifecycle-ui') await (mode === 'emulated-import-lifecycle-ui' ? runDesktopFiniteStoppedImportUi : runDesktopEmulatedImportUi)(cdp, {
        fixture: emulatedRuntimeFixture, evidence, electron, assertOwnedRenderer: () => assertOwnedCdpListener(group),
        ...(mode === 'emulated-import-lifecycle-ui' && process.env.LEGACY_DESKTOP_IMPORT_MIXED_SAVED_ONLY === '1' ? { restartSameProfile: restartEmulatedSameProfile } : {}),
        observeOwnedHost: () => {
          const hosts = groupMembers(group).filter(row => command(row.pid) === `${fixture.node} ${fixture.hostEntry}`);
          assert.equal(hosts.length, 1); hostPid = hosts[0]!.pid;
          evidence.hostChildAfterImport = { ...hosts[0], command: `${fixture.node} ${fixture.hostEntry}`, observedBeforeShutdown: true };
        } });
      else await runDesktopEmulatedRuntimeUi(cdp, { fixture: emulatedRuntimeFixture, evidence, assertOwnedRenderer: () => assertOwnedCdpListener(group),
        ...(mode === 'emulated-claude-lifecycle-ui' ? { restartSameProfile: restartEmulatedSameProfile } : {}) });
      if (mode === 'emulated-extensions-ui' || mode === 'emulated-import-ui' || mode === 'emulated-import-lifecycle-ui')
        object(evidence[mode === 'emulated-extensions-ui' ? 'nativeExtensionsUi' : mode === 'emulated-import-lifecycle-ui' ? 'finiteStoppedImportUiProof' : 'stoppedImportUiProof'])
          .fixturePins = await verifyDesktopEmulatedRuntimeFixture(emulatedRuntimeFixture);
    } else if (emulatedManagementFixture) {
      await runDesktopEmulatedManagementUi(cdp, { fixture: emulatedManagementFixture, evidence, assertOwnedRenderer: () => assertOwnedCdpListener(group) });
    } else if (suggestionMixedMode) {
      assert.ok(suggestionFixture && suggestionMixedModels);
      const setup = await runDesktopNativeNextPromptMixedUi(cdp, { fixture: suggestionFixture,
        models: suggestionMixedModels, group, evidence, assertOwnedRenderer: () => assertOwnedCdpListener(group) });
      hostPid = setup.hostPid; nativeChildren = setup.nativeChildren;
    } else if (questionUiMode) {
      assert.ok(fixture.uiSeed && questionModel);
      await runDesktopCodexQuestionUiSmoke(cdp, { root: fixture.root, seed: fixture.uiSeed, evidence, model: questionModel,
        assertOwnedRenderer: () => assertOwnedCdpListener(group), assertNativeAbsent: () => {
          const table = processTable(); assert.ok(nativeChildren.every(child => !table.some(row => row.pid === child.pid)), 'captured Codex native child absent after original Stop');
        } });
    } else if (activitySource) {
      await runDesktopActivityUiSmoke(cdp, {root:fixture.root, source:activitySource, teamName:activitySource.teamName, memberName:activitySource.memberName, memberId:activitySource.memberId, handleId:fixture.handleId, evidence, assertOwnedRenderer:()=>assertOwnedCdpListener(group), assertNoNativeChildren:phase=>assertNoNativeHostChildren(group,fixture,phase)});
    } else if (processUiMode || controlledProcessMode) {
      hostPid = await qualifyColdProcessUi(cdp, { fixture, evidence, group, processReadbackMode, processReadbackSource,
        ...(packed ? { packedRendererUrl: packed.rendererUrl } : {}), controlledSource: controlledProcess?.source, assertOwnedRenderer: () => assertOwnedCdpListener(group) });
    } else if (await runDesktopNativeQuitMode(cdp, {mode, root: fixture.root, seed: fixture.uiSeed, evidence, model: openCodeLifecycleModel ?? conversationModel, coldMetadata, assertOwnedRenderer: () => assertOwnedCdpListener(group)})) {
      // Exact Quit/readback witnesses are finalized below before fallback cleanup.
    } else if (nativeReviewMode) {
      await runDesktopNativeReview(cdp, { fixture, evidence, model: conversationModel, openCodeReviewModel,
        readback: nativeReviewReadbackMode, continuation: nativeReviewContinuationMode, group, onHostObserved: pid => { hostPid = pid; }, assertOwnedRenderer: () => assertOwnedCdpListener(group) });
    } else if (legacyImportMode) {
      assert.ok(conversationModel);
      const importOptions = {
        fixture, evidence, model: conversationModel, electron,
        assertOwnedRenderer: () => assertOwnedCdpListener(group),
        observeOwnedHost: () => {
          const hosts = groupMembers(group).filter(row => command(row.pid) === `${fixture.node} ${fixture.hostEntry}`);
          assert.equal(hosts.length, 1, 'one actual selected standalone Host after import');
          hostPid = hosts[0]!.pid;
          evidence.hostChildAfterImport = { ...hosts[0], command: `${fixture.node} ${fixture.hostEntry}`, observedBeforeShutdown: true };
        },
      };
      if (donorSavedOnly) await runDesktopDonorSavedImportUi(cdp, importOptions);
      else await runDesktopStoppedImportUiSmoke(cdp, importOptions);
    } else if (approvalUiMode) {
      assert.ok(fixture.uiSeed && conversationModel);
      await runDesktopApprovalUiSmoke(cdp, {root: fixture.root, seed: fixture.uiSeed, evidence, model: conversationModel,
        assertOwnedRenderer: () => assertOwnedCdpListener(group), assertNativeAbsent: () => {
          const table=processTable();assert.ok(nativeChildren.every(child=>!table.some(row=>row.pid===child.pid)),'captured native child absent after original Stop');
        }});
    } else if (mode === 'skills-ui') {
      await runDesktopSkillsUiSmoke(cdp, { root: fixture.root, evidence, assertOwnedRenderer: () => assertOwnedCdpListener(group) });
    } else if (mode === 'native-extensions-ui') {
      await runDesktopNativeExtensionsUiSmoke(cdp, { root: fixture.root, evidence, assertOwnedRenderer: () => assertOwnedCdpListener(group) });
    } else if (taskBoardUiMode) {
      assert.ok(fixture.uiSeed);
      await runDesktopOfflineTaskBoardUiSmoke(cdp, { root: fixture.root, repo, handleId: fixture.handleId,
        seed: fixture.uiSeed, evidence, assertOwnedRenderer: () => assertOwnedCdpListener(group) }, mode);
    } else if (reviewUiMode) {
      assert.ok(fixture.uiSeed);
      await runDesktopReviewUiSmoke(cdp, {
        root: fixture.root, seed: fixture.uiSeed, readback: reviewReadbackMode, evidence,
        assertOwnedRenderer: () => assertOwnedCdpListener(group),
      });
    } else if (mixedMode) {
      assert.ok(mixedModels);
      const mixed: { finishSettings(): Promise<void>; disposeReadObservations?(): void } = await (mixedModels.membership ? runDesktopLiveMembershipUiSmoke : runDesktopMixedCreateLaunchUiSmoke)(cdp, {
        fixture, models: mixedModels, capturedGroup: () => group, evidence,
        assertOwnedRenderer: () => assertOwnedCdpListener(group),
        restartSameProfile: (createdHandleId, afterOriginalQuit, createdProject?: Parameters<typeof restartCapturedDesktopApp>[0]['createdProject']) => restartSameProfile(mixedModels!.membership ? {
          model: mixedModels!.opencode, provider: 'opencode', boundary: 'live-membership-after-stop',
          createdHandleId, ...(createdProject ? { createdProject } : {}), afterOriginalMembershipQuit: afterOriginalQuit,
        } : {
          model: mixedModels!.claude, provider: 'claude', boundary: 'settings-saved-before-launch',
          createdHandleId, afterOriginalSettingsQuit: afterOriginalQuit,
        }),
      });
      finishMixedSettings = mixed.finishSettings;
      disposeMixedReadObservations = mixed.disposeReadObservations;
    } else if (createConfigMode) {
      await runDesktopCreateUiSmoke(cdp, { fixture, evidence, model: conversationModel, assertOwnedRenderer: () => assertOwnedCdpListener(group) });
    } else if (scheduleUiMode) {
      assert.ok(conversationModel && 'scheduleRequests' in conversationModel);
      await runDesktopScheduleUiProof(cdp, { fixture, model: conversationModel, evidence,
        capturedGroup: () => group, assertOwnedRenderer: () => assertOwnedCdpListener(group) });
    } else if (capturedMcpUiMode) {
      assert.ok(capturedMcpModel);
      await runDesktopCapturedMcpUiProof(cdp, { fixture, model: capturedMcpModel, group, evidence,
        assertOwnedRenderer: () => assertOwnedCdpListener(group) });
    } else if (launchDialogMode) {
      assert.ok(fixture.uiSeed && (conversationModel || codexResumeModel || openCodeLifecycleModel));
      await runDesktopLaunchUiSmoke(cdp, {
        ...(checkpointUpgrade ? { currentFixture: () => fixture } : {}),
        fixture, seed: fixture.uiSeed, evidence, ...(conversationModel ? { model: conversationModel } : {}),
        ...(codexResumeModel ? { codexResumeModel } : {}),
        ...(openCodeLifecycleModel ? { openCodeModel: openCodeLifecycleModel } : {}),
        capturedGroup: () => group, onHostObserved: pid => { hostPid = pid; },
        assertOwnedRenderer: () => assertOwnedCdpListener(group),
        ...(mode === 'native-resume-ui' || extensionsUiMode ? { restartSameProfile: (codexSourceSelectionRestart) =>
          restartSameProfile({ model: openCodeLifecycleModel ?? codexResumeModel ?? conversationModel!,
            provider: openCodeLifecycleMode ? 'opencode' : codexResumeMode ? 'codex' : 'claude',
            boundary: extensionsUiMode ? 'extensions-before-launch' : 'resume-after-stop', ...(codexSourceSelectionRestart ? { codexSourceSelectionRestart } : {}) }) } : {}),
      });
    } else if (readbackMode) {
      assert.ok(fixture.uiSeed);
      await runDesktopNativeReadback(cdp, {
        root: fixture.root,
        seed: fixture.uiSeed,
        evidence,
        assertOwnedRenderer: () => assertOwnedCdpListener(group),
        metadataProcessCount: coldMetadata?.metadataProcessCount ?? 0,
        assertNoNativeChildren: () => {
          if (coldMetadata) return coldMetadata.assertNoRuntimeChildren();
          const table = processTable();
          const hosts = table.filter(
            (row) =>
              row.pgid === group && command(row.pid) === `${fixture.node} ${fixture.hostEntry}`
          );
          assert.equal(hosts.length, 1);
          assert.equal(
            table.filter((row) => row.ppid === hosts[0]!.pid).length,
            0,
            'no Native process allocated during saved-state readback'
          );
        },
      });
    } else if (uiMode) {
      assert.ok(fixture.uiSeed, 'UI mode requires canonical offline seed');
      await (conversationMode ? runDesktopComposerUiSmoke : runDesktopTeamUiSmoke)(cdp, {
        root: fixture.root,
        repo,
        seed: fixture.uiSeed,
        assertOwnedRenderer: () => {
          assertOwnedCdpListener(group);
        },
        evidence,
        ...(conversationModel ? { model: conversationModel } : {}),
        ...(conversationMode && openCodeLifecycleModel ? { openCodeModel: openCodeLifecycleModel } : {}),
        ...(nativeStopMode
          ? {
              nativeStop: {
                assertNativeAbsent: () => {
                  const table = processTable();
                  assert.ok(
                    nativeChildren.every((child) => !table.some((row) => row.pid === child.pid)),
                    'captured native child is physically absent after ordinary Stop'
                  );
                },
              },
            }
          : {}),
      });
    } else if (codexAccountMode) {
      await runDesktopCodexAccountProof(cdp, {mode, fixture, evidence, assertOwnedRenderer: () => assertOwnedCdpListener(group)});
    } else {
      await runDesktopBackendBridgeProof(cdp, {
        handleId: fixture.handleId,
        root: fixture.root,
        evidence,
        assertOwnedRenderer: () => {
          assertOwnedCdpListener(group);
        },
      });
    }
    const children = groupMembers(group);
    if (emulatedOnly) {
      if (emulatedRuntimeFixture) await observeDesktopEmulatedRuntimeChildren(group, emulatedRuntimeFixture, 'after-team-read');
      else assertNoNativeHostChildren(group, fixture, 'after-team-read', emulatedManagementFixture?.emulatedManagement);
      object(evidence.emulation).noNativeHostChildren = true;
    }
    const hosts = children.filter(
      (row) => command(row.pid) === `${fixture.node} ${fixture.hostEntry}`
    );
    assert.equal(hosts.length, 1, 'one actual selected standalone Host process');
    hostPid = hosts[0]!.pid;
    evidence.hostChild = {
      ...hosts[0],
      command: `${fixture.node} ${fixture.hostEntry}`,
      observedBeforeShutdown: true,
    };
    const sentinel = (await readFile(fixture.sentinelLog, 'utf8'))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => object(JSON.parse(line) as unknown));
    // Normal Host dev needs no fork preflight; an empty journal records zero calls.
    assert.ok(
      sentinel.every(permittedSentinelObservation),
      'no legacy fork invocation or unexpected provider command is permitted'
    );
    evidence.sentinel = sentinel;
    evidence.preQuitSentinelCount = sentinel.length;
    await capturePendingDesktopNativeQuit(fixture.root, evidence, openCodeLifecycleModel ?? conversationModel);
    quitRequested = true;
    // API diagnostic shutdown, explicitly not a human UI control interaction.
    if (packedRelaunchMode) {
      assert.ok(packed); const originalCdp = cdp; cdp = undefined; // No generic failure-Quit or stale renderer reuse after the one relaunch intent.
      const inputsBefore = conversationModel?.observations.length;
      await observePackedAppRelaunch({ app, cdp: originalCdp, group, hostPid, packed, fixture, evidence, repo, cdpLibrary });
      object(evidence.packedAppRelaunch).nativeInputObservations = { before: inputsBefore, after: conversationModel?.observations.length };
      assert.equal(conversationModel?.observations.length, inputsBefore, 'app relaunch cannot send another native input');
      assert.deepEqual(conversationModel?.failures, []);
    } else await requestDesktopQuitWithObservation(cdp, evidence);
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && processTable().some((row) => row.pid === hostPid)) await tick();
    assert.equal(
      processTable().some((row) => row.pid === hostPid),
      false,
      'captured standalone Host retired during guarded app Quit'
    );
    await observeDesktopMetadataClose(fixture.root, evidence);
    assertCapturedDesktopMetadataAbsent(evidence);
    await verifyDesktopNativeQuitAfterShutdown(mode, fixture.root, evidence, nativeChildren, openCodeLifecycleModel ?? conversationModel, group);
    if (activitySource) await finalizeDesktopActivityReadback(evidence, activitySource, () => assert.equal(processTable().some(row => row.pid === hostPid), false));
    if (mode === 'emulated-claude-lifecycle-ui') await verifyDesktopEmulatedLifecycleQuit(emulatedRuntimeFixture!, evidence);
    if (finishMixedSettings) await finishMixedSettings();
    if (checkpointUpgrade) await checkpointUpgrade.finish();
    evidence.status = 'PASS';
  } catch (error) {
    evidence.failureSource = projectDesktopHarnessFailure(error, repo, desktopProofSources);
    const listenerFailure = readOwnedCdpListenerFailure(error, {
      node: fixture.node, hostEntry: fixture.hostEntry, ...(mcpBuilderEntry ? { mcpBuilderEntry } : {}),
    });
    if (listenerFailure) {
      evidence.cdpListenerFailure = listenerFailure;
      try {
        const line = 'TEST_CDP_LISTENER_FAILURE ' + JSON.stringify(listenerFailure);
        console.log(Buffer.byteLength(line, 'utf8') <= 32 * 1024 ? line :
          'TEST_CDP_LISTENER_FAILURE {"scope":"original-linux-lsof-test-cdp","unavailable":"over-limit"}');
      } catch { /* Diagnostic failure never replaces the original listener assertion. */ }
    }
    evidence.failure =
      error instanceof Error ? error.message.slice(0, 4000) : 'unclassified harness failure';
    const metadataFailure = readDesktopMetadataLineageFailure(error);
    if (metadataFailure) evidence.metadataObservationFailure = metadataFailure;
    if (uiMode && cdp) await captureDesktopRendererFailure(cdp, { group, custody, root: fixture.root, screenshotName: artifacts.failureScreenshot, evidence });
    if ((nativeStopMode || questionUiMode || suggestionMixedMode) && evidence.nativeSetup) {
      try {
        evidence.nativeBeforeFailureQuit = captureDesktopNativeStopPresence(evidence.nativeSetup);
      } catch {
        evidence.nativeBeforeFailureQuit = { unavailable: true };
      }
    }
    if (cdp && !quitRequested) {
      try {
        await requestObservedDesktopClose(cdp, { assertOwnedRenderer: () => assertOwnedCdpListener(group),
          onAttempt: () => { quitRequested = true; }, listenerPresent: () => processTable().some(row => row.pid === evidence.cdpListener),
          evidence, key: 'failureQuit' });
      } catch {
        evidence.failureQuit = {
          attempted: false,
          reason: 'Owned CDP authority unavailable; no unrelated window was closed',
        };
      }
    }
    throw error;
  } finally {
    disposeMixedReadObservations?.();
    evidence.quitRequested = quitRequested;
    await verifyDesktopSourceFreeze(repo, desktopProofSources, selectedSourceHashes, evidence);
    if (cdp) await bounded(cdp.close(), 3000, 'disconnect test renderer').catch(() => undefined);
    const { remaining, cleanupFailure, capturedHostAbsent, hostPid: cleanedHostPid } =
      await cleanupCapturedDesktopApp({ app, group: custody?.launcherGroup ?? group, fixture, evidence, appIdentity, hostPid, packedRelaunchMode, custody });
    hostPid = cleanedHostPid;
    const coldBoundary = evidence.coldResumeBoundary ?? evidence.coldExtensionBoundary ?? evidence.coldSettingsBoundary ?? evidence.coldMembershipBoundary ?? evidence.emulatedColdResumeBoundary;
    if (coldBoundary && object(coldBoundary).secondEpoch) object(coldBoundary).secondCleanup = {
      processGroup: custody?.launcherGroup ?? group, remaining, appExitCode: app.exitCode, appSignalCode: app.signalCode, capturedHostAbsent,
      ...(cleanupFailure ? { cleanupFailure } : {}),
    };
    evidence.cleanup = {
      ...(coldBoundary ? { scope: object(coldBoundary).secondEpoch ? 'second captured app epoch; firstCleanup retained separately' : 'original epoch; second spawn refused' } : {}),
      processGroup: custody?.launcherGroup ?? group, ...(custody ? { desktopProcessGroup: group } : {}),
      remaining,
      appExitCode: app.exitCode,
      appSignalCode: app.signalCode,
      ...(cleanupFailure ? { cleanupFailure } : {}),
      capturedHostObserved: hostPid !== undefined,
      capturedHostAbsent,
      hostExitCode: controlledProcessMode
        ? 'controlled cold Host app shutdown; no provider Runtime allocation; first standalone Host separately observed exit0/null'
        : processUiMode
        ? 'cold Host app shutdown only; intentionally crashed original Host/SDK native custody remains separate HOLD, no cleanup claim'
        : nativeStopMode || launchDialogMode || createConfigMode
        ? 'not exposed by main-owned transport; consult per-flow native custody and physical child observations'
        : readbackMode
          ? 'saved Runtime readback; consult per-flow custody and allocation evidence'
          : 'not exposed by main-owned transport; no separate Host exit code recorded',
    };
    if (cleanupFailure || remaining === null || remaining.length || (!packed && !custody)) evidence.status = 'INCOMPLETE';
    if (emulatedManagementFixture) {
      try { const cleanup = await observeDesktopEmulatedManagementCleanup(emulatedManagementFixture);
        evidence.emulatedManagementCleanup = cleanup; if (!cleanup.absent) evidence.status = 'INCOMPLETE';
      } catch { evidence.emulatedManagementCleanup = { absent: false, observationFailed: true }; evidence.status = 'INCOMPLETE'; }
    }
    if (emulatedRuntimeFixture) {
      try { const cleanup = await observeDesktopEmulatedRuntimeCleanup(emulatedRuntimeFixture);
        evidence.emulatedRuntimeCleanup = cleanup; if (!cleanup.absent) evidence.status = 'INCOMPLETE';
      } catch { evidence.emulatedRuntimeCleanup = { absent: false, observationFailed: true }; evidence.status = 'INCOMPLETE'; }
    }
    try {
      const census = (await readFile(fixture.sentinelLog, 'utf8'))
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => object(JSON.parse(line) as unknown));
      const preQuitCount =
        typeof evidence.preQuitSentinelCount === 'number' ? evidence.preQuitSentinelCount : null;
      if (census.some(legacyForkObservation) || ((packed || emulatedOnly || finiteMembership) && census.some(row => !permittedSentinelObservation(row)))) evidence.status = 'INCOMPLETE';
      evidence.finalSentinelCensus = {
        invocations: census,
        legacyForkInvocations: census.filter(legacyForkObservation).length,
        preQuitCount,
        postQuitOrCleanupInvocations: preQuitCount === null ? null : census.slice(preQuitCount),
        refusedInvocations: census.filter((row) => row.allowed !== true),
        qualification: 'The old fork must have zero invocations. ' + (packed ? 'Provider TEST sentinels refuse every call, including version discovery. Only nonessential version attempts and the isolated shell-environment fixture are admitted observations; any agent/control fallback before or after Quit makes this packed proof incomplete.' :
          emulatedOnly || finiteMembership ? 'Only finite provider version checks and the isolated shell-environment fixture are admitted; any native/control fallback before or after Quit makes this provider-emulation proof incomplete.' :
          'Sentinels refuse nonversion commands without launching providers. Post-Quit/cleanup refusals are retained provider maintenance gaps; they do not prove native execution or full fork-free/P5 qualification.'),
      };
    } catch (error) {
      evidence.sentinelCensusFailure =
        error instanceof Error
          ? error.message.slice(0, 1000)
          : 'unclassified sentinel census failure';
      evidence.status = 'INCOMPLETE';
    }
    // Preserve the receipt even if the identity guard refused cleanup. Detach the
    // log sink before closing it while an unconfirmed captured child remains live.
    for (const captured of appEpochHandles) {
      captured.stdout.unpipe(log); captured.stderr.unpipe(log);
      captured.stdout.resume(); captured.stderr.resume();
    }
    await bounded(new Promise<void>((done) => log.end(done)), 3000, 'close harness log').catch(
      (error: unknown) => {
        evidence.logCleanupFailure =
          error instanceof Error ? error.message : 'unclassified log cleanup failure';
        evidence.status = 'INCOMPLETE';
      }
    );
    if (packed) await verifyDesktopPackedFreeze(
      { path: packedCapturePath!, sha256: process.env.LEGACY_DESKTOP_PACKED_CAPTURE_SHA256! }, packed, evidence);
    if (controlledProcess) {
      try {
        await controlledProcess.cleanup();
        assert.equal(controlledProcess.proof.status, 'PASS');
      } catch (error) {
        evidence.controlledProcessCleanupFailure = error instanceof Error ? error.message : String(error);
        evidence.status = 'INCOMPLETE';
      }
    }
    await verifyDesktopProofInputsAfterCleanup(nativeInputs, fixture, evidence);
    if (finiteBase) await observeDesktopFiniteMembershipCleanup(finiteBase.finiteInitialPeers, evidence);
    await writeFile(receiptPath, JSON.stringify(evidence, null, 2), { mode: 0o600 });
    console.log(JSON.stringify(projectDesktopProofReceiptSummary(evidence, { receiptPath, mode, mixedMode })));
    assertDesktopProofCompleted(evidence, { packed: Boolean(packed), emulatedOnly, controlledProcessMode,
      mode, scheduleUiMode, capturedMcpUiMode, cleanupFailure, remaining });
  }
  if (finiteMembership) assert.equal(evidence.status, 'PASS', 'original finite-peer V2 membership and cleanup must both pass');
  if (mode === 'task-board-cross-team-ui') {
    assert.equal(evidence.status, 'PASS', 'original Taskboard proof and cleanup must finish before owner continuation');
    return { fixture, repo, invocation, cdpLibrary, evidence, receiptPath, frozenSources: desktopProofSources, selectedSourceHashes, previousCustody: custody };
  }
}
let originalFailure: unknown;
try {
  const ownerContinuation = await main();
  if (ownerContinuation) await runDesktopOwnerRoutingContinuation(ownerContinuation);
} catch (error) {
  originalFailure = error;
  throw error;
} finally {
  try { await controlledProcess?.cleanup(); } catch (error) { if (!originalFailure) throw error; }
  await questionModel?.close();
  await suggestionMixedModels?.close();
  await (capturedMcpModel ?? openCodeReviewModel ?? openCodeLifecycleModel ?? codexResumeModel ?? conversationModel)?.close();
  await mixedModels?.close();
}
