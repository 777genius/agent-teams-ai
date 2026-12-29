import assert from 'node:assert/strict';
import { serializedFunction } from '../release-updater/serialized-function.mts';
import { isHostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection.ts';
import { parseHostTeamRunId } from '../../../src/features/agent-backend/contracts/teamRunSelection.ts';
import { retainDiagnosticEvidence } from './diagnosticEvidence.mts';
import { readGatewayBindingDiagnostics } from './gatewayBindingDiagnostics.mts';
import { invoke, poll, withDeadline } from './support.mts';
import { observeOriginalLaunchReceipt } from './runtimeDiagnostic.mts';

import type { NativeReadinessObservation } from './readinessDiagnostics.mts';
import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type {
  TeamAgentRuntimeSnapshot,
  TeamLaunchFailureDiagnosticsBundle,
} from '../../../src/shared/types/team.ts';
import type { DesktopFixture, Page } from './support.mts';

type Classification =
  | 'workspace_trust_required'
  | 'transport_rejected'
  | 'stdin_missing'
  | 'provider_quota'
  | 'provider_auth'
  | 'opencode_runtime_readiness_timeout'
  | 'process_readiness_timeout'
  | 'model_no_bootstrap'
  | 'process_exited'
  | 'opencode_protocol'
  | 'unknown';

export interface NativeLaunchDiagnostics {
  observation: 'available' | 'missing' | 'run_mismatch' | 'unavailable' | 'timed_out';
  exactRunMatched: boolean;
  classification: Classification | null;
  confidence: number | null;
  submitRejected: boolean | null;
  retryable: boolean | null;
  noStdinWarning: boolean | null;
  bootstrapSubmitted: boolean | null;
}

function emptyDiagnostics(
  observation: NativeLaunchDiagnostics['observation']
): NativeLaunchDiagnostics {
  return {
    observation,
    exactRunMatched: false,
    classification: null,
    confidence: null,
    submitRejected: null,
    retryable: null,
    noStdinWarning: null,
    bootstrapSubmitted: null,
  };
}

/** This closure returns only finite facts before the renderer/CDP boundary. */
async function readInRenderer(input: {
  teamName: string;
  runId: string;
  empty: NativeLaunchDiagnostics;
}): Promise<NativeLaunchDiagnostics> {
  const record = (value: unknown): Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const json = (value: unknown): Record<string, unknown> => {
    if (typeof value !== 'string' || value.length > 131_072) return {};
    try {
      return record(JSON.parse(value));
    } catch {
      return {};
    }
  };
  const boolean = (value: unknown) => (typeof value === 'boolean' ? value : null);
  try {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI;
    const bundle = record(await api.teams.getLaunchFailureDiagnostics(input.teamName, input.runId));
    const files = Array.isArray(bundle.files) ? bundle.files.slice(0, 128).map(record) : [];
    const latest = json(
      files.find((file) => file.label === 'launch-failure-artifacts/latest.json')?.content
    );
    const manifestFile = files.find(
      (file) => file.label === 'launch-failure-artifacts/manifest.json'
    );
    const manifest = json(manifestFile?.content);
    if (
      (typeof latest.runId === 'string' && latest.runId !== input.runId) ||
      (typeof manifest.runId === 'string' && manifest.runId !== input.runId) ||
      (typeof manifestFile?.issue === 'string' &&
        manifestFile.issue.startsWith('latest_run_mismatch:'))
    )
      return { ...input.empty, observation: 'run_mismatch' };
    // The reader echoes the requested runId even when latest.json belongs to
    // another run. Only the two persisted identities prove the selected pack.
    if (latest.runId !== input.runId || manifest.runId !== input.runId) return input.empty;
    if (
      typeof bundle.teamName !== 'string' ||
      latest.teamName !== bundle.teamName ||
      manifest.teamName !== bundle.teamName
    )
      return { ...input.empty, observation: 'run_mismatch' };
    const codes: readonly Classification[] = [
      'workspace_trust_required',
      'transport_rejected',
      'stdin_missing',
      'provider_quota',
      'provider_auth',
      'opencode_runtime_readiness_timeout',
      'process_readiness_timeout',
      'model_no_bootstrap',
      'process_exited',
      'opencode_protocol',
      'unknown',
    ];
    const classification = record(bundle.classification);
    const code = codes.find((candidate) => candidate === classification.code) ?? null;
    const breadcrumb = record(bundle.bootstrapTransportBreadcrumb);
    return {
      observation: 'available',
      exactRunMatched: true,
      classification: code,
      confidence:
        code !== null &&
        typeof classification.confidence === 'number' &&
        Number.isFinite(classification.confidence) &&
        classification.confidence >= 0 &&
        classification.confidence <= 1
          ? classification.confidence
          : null,
      submitRejected: boolean(breadcrumb.submitRejected),
      retryable: boolean(breadcrumb.retryable),
      noStdinWarning: boolean(breadcrumb.noStdinWarning),
      bootstrapSubmitted: boolean(breadcrumb.bootstrapSubmitted),
    };
  } catch {
    return { ...input.empty, observation: 'unavailable' };
  }
}

/** Observe only an accepted launch; a timeout never starts another IPC read. */
export async function nativeLaunchDiagnostics(
  page: Pick<Page, 'evaluate'>,
  teamName: string,
  runId: string
): Promise<NativeLaunchDiagnostics> {
  if (
    !/^native-gettok-[a-z0-9]{1,32}$/.test(teamName) ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(runId)
  )
    return emptyDiagnostics('unavailable');
  const deadline = Date.now() + 5000;
  const input = { teamName, runId, empty: emptyDiagnostics('missing') };
  const expression = `(${serializedFunction(readInRenderer)})(${JSON.stringify(input)})`;
  let last = input.empty;
  for (let attempt = 0; attempt < 8 && Date.now() < deadline; attempt += 1) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      last = await Promise.race([
        page.evaluate<NativeLaunchDiagnostics>(expression),
        new Promise<NativeLaunchDiagnostics>((resolve) => {
          timer = setTimeout(
            () => resolve(emptyDiagnostics('timed_out')),
            Math.max(1, deadline - Date.now())
          );
        }),
      ]);
    } catch {
      return emptyDiagnostics('unavailable');
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (last.observation !== 'missing' && last.observation !== 'run_mismatch') return last;
    // Progress is published before the canonical pack writer completes.
    const remaining = deadline - Date.now();
    if (remaining <= 0 || attempt === 7) return last;
    await new Promise<void>((resolve) =>
      setTimeout(resolve, Math.min(250 * 2 ** Math.min(attempt, 2), remaining))
    );
  }
  return last;
}

export async function captureNativeLaunchDiagnostics(
  desktop: Pick<DesktopFixture, 'page' | 'evidence' | 'dirs'>,
  teamName: string,
  runId: string,
  observe: typeof observeOriginalLaunchReceipt = observeOriginalLaunchReceipt,
  readinessReadObservation?: NativeReadinessObservation
): Promise<void> {
  const userData = desktop.dirs?.['user-data'];
  if (typeof userData === 'string') {
    await retainDiagnosticEvidence(
      desktop,
      'gateway-binding-read-diagnostics.json',
      (deadline, signal, elapsedDeadline) =>
        readGatewayBindingDiagnostics(userData, deadline, signal, elapsedDeadline)
    );
  }
  if (isHostTeamSelectionKey(teamName)) {
    parseHostTeamRunId(runId);
    // The original Host diagnostic owner already projects and bounds these
    // observations. Legacy latest.json/manifest files are not Host evidence.
    let bundle: TeamLaunchFailureDiagnosticsBundle;
    try {
      bundle = await poll(
        'captured Host launch diagnostics',
        () =>
          invoke<TeamLaunchFailureDiagnosticsBundle>(
            desktop.page,
            'teams',
            'getLaunchFailureDiagnostics',
            teamName,
            runId
          ),
        5_000
      );
    } catch (error) {
      // A changed/closed Host view can reject every read. Preserve a finite
      // observation without replacing the original launch failure with this one.
      await retainDiagnosticEvidence(desktop, 'launch-failure-diagnostics.json', () => ({
        source: 'captured-host',
        teamName,
        runId,
        ...(readinessReadObservation ? { readinessReadObservation } : {}),
        observation:
          error instanceof Error && /timed out|deadline/i.test(error.message)
            ? 'timed_out'
            : 'unavailable',
      }));
      await retainDiagnosticEvidence(
        desktop,
        'runtime-launch-owner-after-failure.json',
        async (deadline, signal, elapsedDeadline) => ({
          phase: 'before-desktop-stop',
          teamName,
          runId,
          observation: await observe(desktop.dirs.data, runId, deadline, signal, elapsedDeadline),
        })
      );
      return;
    }
    assert.equal(bundle.source, 'captured-host');
    assert.equal(bundle.teamName, teamName);
    assert.equal(bundle.runId, runId);
    await retainDiagnosticEvidence(desktop, 'launch-failure-diagnostics.json', () =>
      readinessReadObservation ? { ...bundle, readinessReadObservation } : bundle
    );
    return;
  }
  const observation = await nativeLaunchDiagnostics(desktop.page, teamName, runId);
  await retainDiagnosticEvidence(desktop, 'launch-failure-diagnostics.json', () => observation);
}

export interface LaunchDialogUi {
  dialogOpen: boolean;
  checking: boolean;
  errorNoticePresent: boolean;
  failure: 'notice' | 'blocked' | 'provider-preparation' | 'provider-error' | null;
  /** Closed reason of a failed model check preparation, from the Desktop's fixed messages. */
  reason?: 'evidence-expired' | 'selection-changed' | 'check-failed' | 'check-unavailable' | null;
}

function readLaunchDialogUi(): LaunchDialogUi {
  const dialog = document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
  const visible = (element: HTMLElement) => element.innerText.replace(/\s+/g, ' ').trim();
  const notices = dialog
    ? [
        ...dialog.querySelectorAll<HTMLElement>(
          '[role="alert"], [class~="border-red-500/40"][class~="bg-red-500/10"]'
        ),
      ]
        .map(visible)
        .filter(Boolean)
    : [];
  // Arbitrary UI/Host messages stay in the renderer; only closed facts cross evaluate.
  const text = dialog ? visible(dialog) : '';
  const reason: LaunchDialogUi['reason'] = /model check expired/i.test(text)
    ? 'evidence-expired'
    : /selection changed during the model checks/.test(text)
      ? 'selection-changed'
      : /model check did not succeed/.test(text)
        ? 'check-failed'
        : /model check (?:timed out|outcome is unknown|is unavailable)/.test(text)
          ? 'check-unavailable'
          : null;
  return {
    dialogOpen: Boolean(dialog),
    checking: /checking/i.test(text),
    errorNoticePresent: notices.length > 0,
    failure:
      notices.length > 0
        ? 'notice'
        : /\bis blocked\b/.test(text)
          ? 'blocked'
          : /Failed to prepare selected providers/.test(text)
            ? 'provider-preparation'
            : /\bERR\b/.test(text)
              ? 'provider-error'
              : null,
    ...(reason ? { reason } : {}),
  };
}

/** One bounded read returning closed facts about the open Launch dialog. */
export function readLaunchDialog(page: Pick<Page, 'evaluate'>): Promise<LaunchDialogUi> {
  return withDeadline(
    'launch dialog observation',
    () => page.evaluate<LaunchDialogUi>(`(${serializedFunction(readLaunchDialogUi)})()`),
    5_000
  );
}

/** Model checks still running: a 'checking...' row or the in-progress provider summary. */
export function launchDialogChecking(ui: LaunchDialogUi): boolean {
  return ui.checking === true;
}

/**
 * A fixed dialog failure classification, or null. Raw notices never become a harness error.
 */
export function launchDialogError(ui: LaunchDialogUi): LaunchDialogUi['failure'] {
  switch (ui.failure) {
    case 'notice':
    case 'blocked':
    case 'provider-preparation':
    case 'provider-error':
      return ui.failure;
    default:
      return null;
  }
}

/** Diagnostic only: closed dialog facts when a Launch step failed. */
export async function captureLaunchDialogEvidence(
  desktop: Pick<DesktopFixture, 'page' | 'evidence'>,
  file: string,
  facts: Record<string, unknown> = {}
): Promise<void> {
  await retainDiagnosticEvidence(desktop, file, async () => ({
    ...facts,
    dialog: await readLaunchDialog(desktop.page),
  }));
}

type AcceptanceInput = {
  teamName: string;
  previousRunId: TeamAgentRuntimeSnapshot['runId'];
};

function readAcceptanceUi(input: AcceptanceInput) {
  const store = (
    window as unknown as {
      __agentTeamsDevStore: {
        getState(): { currentProvisioningRunIdByTeam: Record<string, unknown> };
      };
    }
  ).__agentTeamsDevStore;
  const runId = store.getState().currentProvisioningRunIdByTeam[input.teamName];
  const dialog = document.querySelector('[role="dialog"][data-state="open"]');
  const submit = dialog?.querySelector<HTMLButtonElement>('button.h-11.min-w-40');
  return {
    runIdPresent: typeof runId === 'string',
    runIdChanged: typeof runId === 'string' && runId !== input.previousRunId,
    dialogOpen: Boolean(dialog),
    submitDisabled: submit?.disabled ?? null,
    submitBusy: submit ? Boolean(submit.querySelector('.animate-spin')) : null,
    redNoticePresent: Boolean(dialog?.querySelector('[class~="border-red-500/40"]')),
    alertPresent: Boolean(dialog?.querySelector('[role="alert"]')),
  };
}

async function readAcceptanceRuntime(input: AcceptanceInput) {
  const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI;
  const runtime = await api.teams.getTeamAgentRuntime(input.teamName);
  return {
    runIdPresent: typeof runtime.runId === 'string',
    runIdChanged: typeof runtime.runId === 'string' && runtime.runId !== input.previousRunId,
  };
}

/** One failure-only observation of each existing read surface, before Stop. */
export async function captureNativeLaunchAcceptanceFailure(
  desktop: Pick<DesktopFixture, 'page' | 'evidence'>,
  teamName: string,
  previousRunId: AcceptanceInput['previousRunId']
): Promise<void> {
  const input = JSON.stringify({ teamName, previousRunId });
  const [ui, runtime, dialog] = await Promise.all([
    withDeadline(
      'launch acceptance UI observation',
      () => desktop.page.evaluate(`(${serializedFunction(readAcceptanceUi)})(${input})`),
      5_000
    ).catch(() => null),
    withDeadline(
      'launch acceptance runtime observation',
      () => desktop.page.evaluate(`(${serializedFunction(readAcceptanceRuntime)})(${input})`),
      5_000
    ).catch(() => null),
    // The same closed dialog facts as a failed preparation; never raw text or notices.
    readLaunchDialog(desktop.page).catch(() => null),
  ]);
  await retainDiagnosticEvidence(desktop, 'launch-acceptance-failure.json', () => ({
    ui,
    runtime,
    dialog,
  }));
}
