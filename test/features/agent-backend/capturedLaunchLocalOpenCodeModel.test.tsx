import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { prepareCapturedTeamModels } from '../../../src/features/agent-backend/main/application/prepareCapturedTeamModels';
import { FileTeamModelProbeIntents } from '../../../src/features/agent-backend/main/infrastructure/FileTeamModelProbeIntents';
import { createPrepareProvisioningHandler } from '../../../src/main/ipc/teams/createPrepareProvisioningHandler';
import { currentCreatedTeamReadiness } from '../../../src/renderer/components/team/dialogs/createdTeamLaunchReadiness';
import { createProviderSubmissionFence } from '../../../src/renderer/components/team/dialogs/optionalProviderPreflight';
import { runProviderPrepareDiagnostics } from '../../../src/renderer/components/team/dialogs/providerPrepareDiagnostics';
import { LOCAL_TEAM_TOOLS_UNCONFIRMED } from '../../../src/renderer/components/team/dialogs/providerPrepareDiagnosticsModels';
import { updateProviderCheck } from '../../../src/renderer/components/team/dialogs/provisioningProviderChecks';
import { useCapturedTeamLaunchReadiness } from '../../../src/renderer/components/team/dialogs/useCapturedTeamLaunchReadiness';
import { keepsCapturedProof } from '../../../src/renderer/components/team/dialogs/withCapturedTeamReadiness';
import { bindTeamProvisioningContext } from '../../../src/shared/utils/teamProvisioningContext';

import type {
  BackendLaunchConfigurationView,
  BackendLaunchModelProbe,
} from '../../../src/features/agent-backend/contracts/launch';
import type {
  AgentBackendApi,
  BackendOperationRequest,
  BackendOperationResult,
} from '../../../src/features/agent-backend/contracts/operations';
import type { ProvisioningProviderCheck } from '../../../src/renderer/components/team/dialogs/provisioningProviderChecks';
import type { TeamsAPI } from '../../../src/shared/types/api';
import type {
  CapturedTeamReadiness,
  TeamLaunchRequest,
  TeamProvisioningModelCheckRequest,
  TeamProvisioningPrepareResult,
} from '../../../src/shared/types/team';
import type { IpcMainInvokeEvent } from 'electron';

/**
 * capturedLaunchLocalOpenCodeModel.test.tsx follows one Host Team Launch whose OpenCode member
 * runs a local model: the IPC handler, the captured Host preparation, the dialog diagnostics,
 * the provider check update the Launch dialog makes, and the Launch submission capture.
 * Before Host Teams, such a model launched with a note. Its Host proof must still reach Launch,
 * and no path may create a proof or a "team tools verified" line the Host did not give.
 */

vi.mock('@renderer/store', () => ({
  useStore: (select: (state: Record<string, unknown>) => unknown) => select({}),
}));

const TEAM = 'host-team:TEST-original';
const CWD = '/TEST/workspace';
const PREPARATION = 'TEST-ui-preparation';
const SUBMISSION_CHANGED =
  'The selected model check changed. Check the current selection before launching.';

function hostTeam() {
  const probes = new Map<string, BackendLaunchModelProbe>();
  const host = { probeOk: true };
  const members: BackendLaunchConfigurationView['members'] = [
    {
      memberId: 'TEST-lead',
      label: 'Lead',
      role: 'lead',
      selected: {
        provider: 'claude',
        workspace: CWD,
        model: 'saved-model',
        capabilities: ['model'],
      },
    },
    {
      memberId: 'TEST-first',
      label: 'first',
      role: 'member',
      selected: {
        provider: 'opencode',
        workspace: CWD,
        workspaceInherited: true,
        model: 'saved',
        capabilities: ['model', 'effort'],
      },
    },
  ];
  const reply = (request: BackendOperationRequest): BackendOperationResult => {
    if (request.operation === 'team.launch.model.configuration.read')
      return {
        ok: true,
        value: {
          source: { sourceId: 'TEST-launch', rosterRevision: 'TEST-roster' },
          members: structuredClone(members),
        },
      };
    if (!request.operation.startsWith('team.launch.probe.') || !('model' in request.payload))
      throw new Error('Unexpected effect');
    if (request.operation === 'team.launch.probe.start')
      // The Host completes a local model check with ok only for its own readiness decision
      // "allow": the model answered, and team coordination was compatible or unavailable.
      probes.set(request.commandId, {
        ...request.payload,
        commandId: request.commandId,
        phase: 'completed',
        ok: host.probeOk,
        expiresAt: Date.now() + 60_000,
      });
    return { ok: true, value: probes.get(request.commandId) ?? null };
  };
  const backend: AgentBackendApi = {
    getConnections: vi.fn(),
    invoke: vi.fn((request: BackendOperationRequest) =>
      Promise.resolve().then(() => reply(request))
    ),
  };
  return { backend, host };
}

const memberCheck = (model: string): TeamProvisioningModelCheckRequest => ({
  providerId: 'opencode',
  model,
  targets: [{ kind: 'member', name: 'first' }],
});

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (let step = cleanup.pop(); step; step = cleanup.pop()) await step();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The Launch dialog for the Host Team, with its real captured readiness hook. */
async function openLaunchDialog(options: { model: string; preparationId?: string }) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const team = hostTeam();
  const directory = await mkdtemp(join(tmpdir(), 'TEST-local-model-launch-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const choices = [memberCheck(options.model)];
  const handler = createPrepareProvisioningHandler(
    vi.fn(),
    () => true,
    (_event, context, cwd, request) =>
      prepareCapturedTeamModels({
        backend: team.backend,
        handle: { handleId: 'TEST-original' },
        isCurrent: () => true,
        wait: () => Promise.resolve(),
        intents: new FileTeamModelProbeIntents(directory),
        request: {
          ...request,
          cwd,
          selectedModelChecks: context.selectedModelChecks,
          preparationId: context.preparationId,
        },
      })
  );
  const prepare: TeamsAPI['prepareProvisioning'] = async (...args) => {
    const result = await handler({} as IpcMainInvokeEvent, ...args);
    if (!result.success || !result.data) throw new Error(result.error);
    return result.data;
  };
  const input = {
    sourceRevision: 'TEST-configuration',
    open: true,
    teamName: TEAM,
    preparationId: options.preparationId ?? PREPARATION,
    cwd: CWD,
    selectedModelChecks: choices,
    limitContext: false,
    draft: { prompt: 'TEST' },
    fence: createProviderSubmissionFence(),
  };
  let readiness!: ReturnType<typeof useCapturedTeamLaunchReadiness>;
  let checks: ProvisioningProviderCheck[] = [
    { providerId: 'opencode', status: 'checking', details: [] },
  ];
  function Dialog(): null {
    readiness = useCapturedTeamLaunchReadiness({ ...input, checks });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const render = () => act(() => root.render(<Dialog />));
  cleanup.push(() => act(() => root.unmount()));
  render();
  return {
    team,
    get checks() {
      return checks;
    },
    setChecks(next: ProvisioningProviderCheck[]) {
      checks = next;
      render();
    },
    /** One provider plan exactly as LaunchTeamDialog runs and records it. */
    async check() {
      let result!: Awaited<ReturnType<typeof readiness.runPreflight>>;
      await act(async () => {
        result = await readiness.runPreflight(
          { cacheKey: 'TEST-opencode', requestSignature: 'TEST-opencode' },
          {
            cwd: CWD,
            providerId: 'opencode',
            selectedModelIds: [options.model],
            selectedModelChecks: choices,
            limitContext: false,
            prepareProvisioning: bindTeamProvisioningContext(prepare, {
              kind: 'team',
              teamName: TEAM,
              selectedModelChecks: choices,
              ...(options.preparationId === undefined ? {} : { preparationId: PREPARATION }),
            }),
          }
        );
      });
      this.setChecks(
        updateProviderCheck(checks, 'opencode', {
          status: result.status,
          capturedTeamReadiness: result.capturedTeamReadiness,
          capturedTeamDraftSignature: result.capturedTeamDraftSignature,
          details: result.details,
        })
      );
      return result;
    },
    submit: () => readiness.captureForSubmit({ teamName: TEAM, cwd: CWD } as TeamLaunchRequest),
  };
}

describe('captured Launch of a Host Team with a local OpenCode model', () => {
  it.each(['lmstudio', 'ollama'])(
    'launches with the Host proof while the %s model notes untested team tools',
    async (source) => {
      const model = `${source}/first-model`;
      const dialog = await openLaunchDialog({ model, preparationId: PREPARATION });
      const result = await dialog.check();
      // Before this fix the Launch click threw SUBMISSION_CHANGED here.
      let request!: TeamLaunchRequest;
      expect(() => {
        request = dialog.submit();
      }).not.toThrow();

      expect(result.status).toBe('notes');
      expect(Object.keys(result.modelResultsById)).toEqual([model]);
      const [modelResult] = Object.values(result.modelResultsById);
      expect(modelResult?.status).toBe('notes');
      expect(modelResult?.line).toMatch(/response verified; team tools not tested$/);
      // The dialog never claims team tools it did not see verified.
      expect(result.details.join('\n')).not.toMatch(/team tools verified/i);
      expect(result.capturedTeamReadiness?.preparationId).toBe(PREPARATION);
      expect(request.modelPreparation).toEqual({
        preparationId: PREPARATION,
        selections: result.capturedTeamReadiness!.selections,
      });
      expect(request.modelPreparation?.selections).toEqual([
        expect.objectContaining({ memberId: 'TEST-first', model }),
      ]);
    }
  );

  it('never launches a local model whose Host check did not succeed', async () => {
    const dialog = await openLaunchDialog({
      model: 'lmstudio/first-model',
      preparationId: PREPARATION,
    });
    dialog.team.host.probeOk = false;
    const result = await dialog.check();
    expect(result.status).toBe('failed');
    expect(result.capturedTeamReadiness).toBeUndefined();
    expect(() => dialog.submit()).toThrow(SUBMISSION_CHANGED);
  });

  it.each([
    ['local', 'lmstudio/first-model', 'notes'],
    ['cloud', 'TEST-provider/remote-model', 'ready'],
  ] as const)(
    'never launches a %s model the Host gave no proof for',
    async (_kind, model, status) => {
      // Without the dialog preparation the Host checks the model but issues no Launch proof.
      const dialog = await openLaunchDialog({ model });
      const result = await dialog.check();
      expect(result.status).toBe(status);
      expect(result.capturedTeamReadiness).toBeUndefined();
      expect(() => dialog.submit()).toThrow(SUBMISSION_CHANGED);
    }
  );

  it.each([
    [
      'expired',
      (proof: CapturedTeamReadiness) => proof,
      (proof: CapturedTeamReadiness) => proof.expiresAt,
    ],
    [
      'for another Team',
      (proof: CapturedTeamReadiness) => ({ ...proof, handleId: 'TEST-other' }),
      null,
    ],
    [
      'for another preparation',
      (proof: CapturedTeamReadiness) => ({ ...proof, preparationId: 'TEST-other' }),
      null,
    ],
  ] as const)('never launches with a proof %s', async (_kind, change, clock) => {
    const dialog = await openLaunchDialog({
      model: 'lmstudio/first-model',
      preparationId: PREPARATION,
    });
    await dialog.check();
    const [check] = dialog.checks;
    expect(check.status).toBe('notes');
    expect(check.capturedTeamReadiness).toBeDefined();
    dialog.setChecks([{ ...check, capturedTeamReadiness: change(check.capturedTeamReadiness!) }]);
    if (clock) vi.spyOn(Date, 'now').mockReturnValue(clock(check.capturedTeamReadiness!));
    expect(() => dialog.submit()).toThrow(SUBMISSION_CHANGED);
  });

  it('never launches from a failed check even when it still carries a proof', async () => {
    const dialog = await openLaunchDialog({
      model: 'lmstudio/first-model',
      preparationId: PREPARATION,
    });
    await dialog.check();
    dialog.setChecks([{ ...dialog.checks[0], status: 'failed' }]);
    expect(() => dialog.submit()).toThrow(SUBMISSION_CHANGED);
  });
});

describe('a local model note keeps only the Host proof it came with', () => {
  const models = ['lmstudio/first-model', 'lmstudio/second-model'];
  const launchProof: CapturedTeamReadiness = {
    handleId: 'TEST-original',
    preparationId: PREPARATION,
    launchId: 'TEST-launch',
    rosterRevision: 'TEST-roster',
    selectionSignature: 'TEST-signature',
    expiresAt: Date.now() + 60_000,
  };
  const run = (prepared: TeamProvisioningPrepareResult) =>
    runProviderPrepareDiagnostics({
      cwd: CWD,
      providerId: 'opencode',
      selectedModelIds: models,
      prepareProvisioning: vi.fn(() => Promise.resolve(prepared)),
    });

  it('keeps it when untested team tools are the only note', async () => {
    const result = await run({ ready: true, message: 'OK', capturedTeamReadiness: launchProof });
    expect(result.status).toBe('notes');
    expect(result.capturedTeamReadiness).toEqual(launchProof);
  });

  it.each([
    ['a runtime warning', { warnings: ['TEST runtime warning.'] }],
    [
      'a model warning',
      { details: [`Selected model ${models[1]} could not be verified. TEST warning.`] },
    ],
  ])('drops it next to %s', async (_kind, extra) => {
    const result = await run({
      ready: true,
      message: 'OK',
      capturedTeamReadiness: launchProof,
      ...extra,
    });
    expect(result.status).toBe('notes');
    expect(result.capturedTeamReadiness).toBeUndefined();
  });

  it('drops it next to a pending deep check that has no warning line', async () => {
    const result = await run({
      ready: true,
      message: 'OK',
      capturedTeamReadiness: launchProof,
      details: [`Selected model ${models[1]} is compatible. Deep verification pending.`],
    });
    const [local, pending] = Object.values(result.modelResultsById);
    expect(local?.noteCode).toBe(LOCAL_TEAM_TOOLS_UNCONFIRMED);
    expect(pending?.status).toBe('notes');
    expect(pending?.warningLine).toBeNull();
    expect(result.warnings).toEqual([local?.warningLine]);
    expect(result.status).toBe('notes');
    expect(result.capturedTeamReadiness).toBeUndefined();
  });

  it('never keeps it for notes without a local model note', () => {
    const notes = { status: 'notes' as const, details: [], warnings: [], modelResultsById: {} };
    expect(keepsCapturedProof(notes)).toBe(false);
    expect(keepsCapturedProof({ ...notes, status: 'failed' })).toBe(false);
    const line = 'A - response verified; team tools not tested';
    expect(
      keepsCapturedProof({
        ...notes,
        warnings: [line],
        modelResultsById: {
          a: { status: 'notes', line, warningLine: line, noteCode: LOCAL_TEAM_TOOLS_UNCONFIRMED },
          b: { status: 'notes', line: 'B - compatible, deep verification pending...' },
        },
      })
    ).toBe(false);
  });

  it('lets a Create check keep its Host proof with the same note', async () => {
    const createdProof = {
      preparationId: 'TEST-create',
      selectionSignature: 'TEST-create-signature',
      draftDigest: 'a'.repeat(64),
      expiresAt: Date.now() + 60_000,
    };
    const result = await runProviderPrepareDiagnostics({
      cwd: CWD,
      providerId: 'opencode',
      selectedModelIds: [models[0]],
      prepareProvisioning: vi.fn(() =>
        Promise.resolve({ ready: true, message: 'OK', createdTeamReadiness: createdProof })
      ),
    });
    expect(result.status).toBe('notes');
    const check: ProvisioningProviderCheck = {
      providerId: 'opencode',
      status: result.status,
      details: result.details,
      createdTeamReadiness: result.createdTeamReadiness,
      createdTeamDraftSignature: 'TEST-draft',
    };
    const scope = {
      open: true,
      preparationId: createdProof.preparationId,
      selectionSignature: createdProof.selectionSignature,
      draftSignature: 'TEST-draft',
    };
    expect(currentCreatedTeamReadiness(scope, [check], Date.now())).toEqual(createdProof);
    expect(
      currentCreatedTeamReadiness(scope, [{ ...check, status: 'failed' }], Date.now())
    ).toBeUndefined();
  });
});
