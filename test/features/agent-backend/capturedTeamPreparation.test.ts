import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { LAUNCH_CAPTURE_BUDGET_MS } from '@agent-teams/legacy-agent-host/management/readiness-epoch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { projectLaunchModelConfiguration } from '../../../src/features/agent-backend/main/adapters/output/projectLaunchConfiguration';
import {
  prepareCapturedTeamModels,
  STATUS_POLLS_PER_FULL_READ,
} from '../../../src/features/agent-backend/main/application/prepareCapturedTeamModels';
import { FileTeamModelProbeIntents } from '../../../src/features/agent-backend/main/infrastructure/FileTeamModelProbeIntents';
import { createPrepareProvisioningHandler } from '../../../src/main/ipc/teams/createPrepareProvisioningHandler';
import { runProviderPrepareDiagnostics } from '../../../src/renderer/components/team/dialogs/providerPrepareDiagnostics';
import { getProvisioningModelIssue } from '../../../src/renderer/components/team/dialogs/provisioningModelIssues';
import { capturedTeamSelectionSignature } from '../../../src/shared/utils/capturedTeamReadiness';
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
import type { TeamsAPI } from '../../../src/shared/types/api';
import type { TeamProvisioningModelCheckRequest } from '../../../src/shared/types/team';
import type { IpcMainInvokeEvent } from 'electron';

/**
 * capturedTeamPreparation.test.ts exercises dialog preparation against controlled
 * Host observations and the real durable intent store. The fixtures distinguish
 * repeated original reads from new model dispatches, so unavailable outcomes,
 * expired evidence and explicit preparation changes cannot silently replay work.
 */

function fixture() {
  let current = true;
  const probes = new Map<string, BackendLaunchModelProbe>();
  const view: BackendLaunchConfigurationView = {
    launch: {
      launchId: 'TEST-launch',
      rosterRevision: 'TEST-roster',
      status: 'pending',
      ready: 0,
      expected: 1,
      retryCapability: 'same-binding-no-allocation-only',
      members: [],
    },
    members: [
      {
        memberId: 'TEST-member',
        label: 'Lead',
        role: 'lead',
        selected: {
          provider: 'claude',
          workspace: '/TEST/workspace',
          model: 'saved-model',
          effort: 'medium',
          capabilities: ['model', 'effort', 'context'],
        },
      },
    ],
  };
  const calls: BackendOperationRequest[] = [];
  const starts: BackendOperationRequest[] = [];
  const backend: AgentBackendApi = {
    getConnections: vi.fn(),
    invoke: vi.fn(async (request): Promise<BackendOperationResult> => {
      calls.push(structuredClone(request));
      if (request.operation === 'team.launch.model.configuration.read')
        return {
          ok: true,
          value: {
            source: {
              sourceId: view.launch.launchId,
              rosterRevision: view.launch.rosterRevision,
            },
            members: structuredClone(view.members),
          },
        };
      if (!request.operation.startsWith('team.launch.probe.') || !('model' in request.payload))
        throw new Error('Unexpected effect');
      if (request.operation === 'team.launch.probe.start') {
        starts.push(structuredClone(request));
        probes.set(request.commandId, {
          ...request.payload,
          commandId: request.commandId,
          phase: 'completed',
          ok: true,
          expiresAt: Date.now() + 60000,
        });
      }
      if (request.operation === 'team.launch.probe.cancel') {
        const probe = probes.get(request.commandId);
        if (probe && probe.phase === 'running')
          probes.set(request.commandId, {
            ...probe,
            phase: 'cancelled',
            ok: false,
          });
      }
      return { ok: true, value: probes.get(request.commandId) ?? null };
    }),
  };
  const options = {
    backend,
    handle: { handleId: 'TEST-original' },
    request: {
      cwd: '/TEST/workspace',
      providerId: 'anthropic' as const,
      providerIds: ['anthropic' as const],
      modelChecks: [
        {
          providerId: 'anthropic' as const,
          model: 'edited-model',
          effort: 'medium' as const,
        },
      ],
      limitContext: true,
    },
    isCurrent: () => current,
    wait: async () => {},
  };
  return {
    options,
    backend,
    view,
    calls,
    starts,
    probes,
    revoke: () => {
      current = false;
    },
  };
}

describe('captured Team preparation from existing dialog requests', () => {
  it('names the Host reason when the launch settings cannot be read', async () => {
    const f = fixture();
    f.backend.invoke = vi.fn(async () => ({
      ok: false as const,
      code: 'hold' as const,
      outcome: 'unknown' as const,
      reason: 'saved-model-runtime-history',
    }));
    await expect(prepareCapturedTeamModels(f.options)).resolves.toMatchObject({
      ready: false,
      message:
        'The captured Team model check is unavailable (settings-saved-model-runtime-history). Its original intent is retained.',
    });
  });

  it('never shows the text of an unexpected error in the dialog', async () => {
    const f = fixture();
    f.backend.invoke = vi.fn(async () => {
      throw new Error('TEST failure at /TEST/private/path/secret.json');
    });
    const prepared = await prepareCapturedTeamModels(f.options);
    expect(prepared.message).toBe(
      'The captured Team model check is unavailable (unexpected). Its original intent is retained.'
    );
  });

  it.each([
    ['refused', 'The model check for bob did not pass.'],
    ['unknown', 'The model check for bob did not finish (hold)'],
  ])('names the member and model of a %s check in the dialog', async (outcome, reason) => {
    const f = fixture();
    const lead = f.view.members[0];
    f.view.members.push(
      { ...lead, memberId: 'TEST-bob', label: 'bob', role: 'member' },
      { ...lead, memberId: 'TEST-carol', label: 'carol', role: 'member' }
    );
    const original = f.backend.invoke;
    f.backend.invoke = async (request) => {
      const result = await original(request);
      if (
        !request.operation.startsWith('team.launch.probe.') ||
        !('model' in request.payload) ||
        request.payload.model !== 'claude-bogus-9' ||
        !result.ok ||
        !result.value
      )
        return result;
      return outcome === 'refused'
        ? ({ ok: true, value: { ...result.value, ok: false } } as BackendOperationResult)
        : { ok: false, code: 'hold', outcome: 'unknown' };
    };
    const check = (model: string, target: { kind: 'lead' } | { kind: 'member'; name: string }) => ({
      providerId: 'anthropic' as const,
      model,
      effort: 'medium' as const,
      targets: [target],
    });
    const selectedModelChecks: TeamProvisioningModelCheckRequest[] = [
      check('claude-sonnet-4-6', { kind: 'lead' }),
      check('claude-bogus-9', { kind: 'member', name: 'bob' }),
      check('claude-opus-4-6', { kind: 'member', name: 'carol' }),
    ];
    const diagnostics = await runProviderPrepareDiagnostics({
      cwd: '/TEST/workspace',
      providerId: 'anthropic',
      selectedModelIds: selectedModelChecks.map((row) => row.model),
      selectedModelChecks,
      limitContext: true,
      prepareProvisioning: () =>
        prepareCapturedTeamModels({
          ...f.options,
          request: { ...f.options.request, modelChecks: undefined, selectedModelChecks },
        }),
    });
    const checks = [{ providerId: 'anthropic' as const, ...diagnostics }];
    const issue = (model: string) => getProvisioningModelIssue(checks, 'anthropic', model);
    expect(diagnostics.status).toBe('failed');
    expect(issue('claude-bogus-9')).toMatchObject({
      kind: 'unavailable',
      reason: expect.stringContaining(reason),
    });
    // Neither the passed model nor the one still waiting is blamed.
    expect(issue('claude-sonnet-4-6')).toBeNull();
    expect(issue('claude-opus-4-6')).toBeNull();
  });

  it('accepts advancing Host observation time while retaining the same launch selection', async () => {
    const f = fixture();
    const original = f.backend.invoke;
    let reads = 0;
    f.backend.invoke = async (request) => {
      if (request.operation === 'team.launch.model.configuration.read')
        f.view.launch.observedAtMs = 1000 + ++reads;
      return original(request);
    };
    expect((await prepareCapturedTeamModels(f.options)).ready).toBe(true);
    expect(reads).toBe(2);
    expect(f.starts).toHaveLength(1);
  });
  it('checks a definition awaiting its project in the dialog project and names it in every check', async () => {
    const f = fixture();
    const project = resolve('/TEST/workspace');
    const original = f.backend.invoke;
    f.backend.invoke = async (request) => {
      const result = await original(request);
      if (request.operation !== 'team.launch.model.configuration.read') return result;
      expect(request.payload).toEqual({ projectPath: project });
      if (!result.ok || !result.value || !('source' in result.value)) throw new Error('TEST');
      const value = { ...result.value, source: { ...result.value.source, projectPath: project } };
      // The Desktop boundary refuses a project the request did not select.
      expect(() => projectLaunchModelConfiguration(value, resolve('/TEST/other'))).toThrow();
      expect(() => projectLaunchModelConfiguration(value)).toThrow();
      return { ok: true, value: projectLaunchModelConfiguration(value, project) };
    };
    const directory = await mkdtemp(join(tmpdir(), 'TEST-awaiting-project-'));
    const prepared = await prepareCapturedTeamModels({
      ...f.options,
      request: { ...f.options.request, preparationId: 'TEST-preparation' },
      intents: new FileTeamModelProbeIntents(directory),
    }).finally(() => rm(directory, { recursive: true, force: true }));
    expect(prepared.ready).toBe(true);
    expect(f.starts.map((row) => row.payload)).toEqual([
      expect.objectContaining({ launchId: 'TEST-launch', projectPath: project }),
    ]);
    expect(prepared.capturedTeamReadiness?.selections).toEqual([
      expect.objectContaining({ projectPath: project }),
    ]);
  });
  it('reads the original ID before dispatch and reuses Host evidence after warm and cold caller recreation', async () => {
    const f = fixture();
    expect(await prepareCapturedTeamModels(f.options)).toMatchObject({
      ready: true,
    });
    const firstId = f.starts[0]!.commandId;
    expect(f.calls[1]).toMatchObject({
      commandId: firstId,
      operation: 'team.launch.probe.read',
    });
    expect(f.starts[0]).toMatchObject({
      payload: {
        model: 'edited-model',
        effort: 'medium',
        context: 'model-default',
        memberId: 'TEST-member',
      },
    });
    expect(
      await prepareCapturedTeamModels({
        ...f.options,
        handle: { ...f.options.handle },
        request: structuredClone(f.options.request),
      })
    ).toMatchObject({ ready: true });
    expect(f.starts).toHaveLength(1);
    expect(
      f.calls
        .filter((call) => call.operation === 'team.launch.probe.read')
        .map((call) => call.commandId)
    ).toEqual([firstId, firstId]);
  });

  it('retains full choices on a cached runtime-only diagnostics call', async () => {
    const f = fixture();
    expect((await prepareCapturedTeamModels(f.options)).ready).toBe(true);
    const { modelChecks, ...request } = f.options.request;
    expect(
      (
        await prepareCapturedTeamModels({
          ...f.options,
          request: { ...request, selectedModelChecks: modelChecks },
        })
      ).ready
    ).toBe(true);
    expect(f.starts).toHaveLength(1);
  });

  it('never turns an unavailable read or an expired completed proof into a new model request', async () => {
    const f = fixture();
    await prepareCapturedTeamModels(f.options);
    const saved = f.probes.get(f.starts[0]!.commandId)!;
    saved.expiresAt = Date.now() - 1;
    expect(await prepareCapturedTeamModels(f.options)).toMatchObject({
      ready: false,
      message: expect.stringContaining('expired'),
    });
    expect(f.starts).toHaveLength(1);
    vi.mocked(f.backend.invoke).mockResolvedValue({
      ok: false,
      code: 'unavailable',
      outcome: 'unknown',
    });
    expect((await prepareCapturedTeamModels(f.options)).ready).toBe(false);
    expect(f.starts).toHaveLength(1);
  });

  it.each([undefined, 'monthly-limit'] as const)(
    'keeps a pre-dispatch budget refusal (%s) visible without consuming a native model request',
    async (budgetReason) => {
      const f = fixture();
      const original = f.backend.invoke;
      f.backend.invoke = async (request) => {
        if (request.operation === 'team.launch.probe.start') {
          f.calls.push(structuredClone(request));
          return {
            ok: false,
            code: 'budget-blocked',
            outcome: 'not-dispatched',
            ...(budgetReason ? { budgetReason } : {}),
          };
        }
        return original(request);
      };
      expect(await prepareCapturedTeamModels(f.options)).toMatchObject({
        ready: false,
        message: expect.stringContaining(
          budgetReason === 'monthly-limit'
            ? 'TEAM_BUDGET_BLOCKED: Cannot launch (monthly budget reached).'
            : 'TEAM_BUDGET_BLOCKED: Cannot launch. Review'
        ),
      });
      expect(f.starts).toHaveLength(0);
      f.backend.invoke = original;
      expect((await prepareCapturedTeamModels(f.options)).ready).toBe(true);
      expect(f.starts).toHaveLength(1);
      const attempts = f.calls.filter((request) => request.operation === 'team.launch.probe.start');
      expect(attempts).toHaveLength(2);
      expect(attempts[0].commandId).toBe(attempts[1].commandId);
    }
  );

  it('does not repeat a dispatch whose response was lost', async () => {
    const f = fixture();
    const original = f.backend.invoke;
    f.backend.invoke = async (request) => {
      const result = await original(request);
      if (request.operation === 'team.launch.probe.start') throw new Error('TEST response lost');
      return result;
    };
    expect((await prepareCapturedTeamModels(f.options)).ready).toBe(false);
    expect(f.starts).toHaveLength(1);
    f.backend.invoke = original;
    expect((await prepareCapturedTeamModels(f.options)).ready).toBe(true); // Recovered original outcome.
    expect(f.starts).toHaveLength(1);
    expect(f.calls.filter((call) => call.operation === 'team.launch.probe.cancel')).toMatchObject([
      {
        handle: { handleId: 'TEST-original' },
        commandId: f.starts[0]!.commandId,
      },
    ]);
  });

  it('cleans the exact running original on a roster-only read conflict while the foreground remains current', async () => {
    const f = fixture(),
      original = f.backend.invoke;
    let dispatched = false;
    f.backend.invoke = async (request) => {
      if (request.operation === 'team.launch.probe.read' && dispatched) {
        f.calls.push(structuredClone(request));
        return { ok: false, code: 'conflict', outcome: 'not-dispatched' };
      }
      const result = await original(request);
      if (
        request.operation === 'team.launch.probe.start' &&
        result.ok &&
        result.value &&
        'phase' in result.value
      ) {
        dispatched = true;
        const running = {
          ...result.value,
          phase: 'running' as const,
          ok: false,
        } as BackendLaunchModelProbe;
        f.probes.set(request.commandId, running);
        return { ok: true, value: running };
      }
      return result;
    };
    expect(f.options.isCurrent()).toBe(true);
    expect((await prepareCapturedTeamModels(f.options)).ready).toBe(false);
    expect(f.options.isCurrent()).toBe(true);
    expect(f.starts).toHaveLength(1);
    expect(f.calls.at(-1)).toMatchObject({
      operation: 'team.launch.probe.cancel',
      handle: { handleId: 'TEST-original' },
      commandId: f.starts[0]!.commandId,
      payload: f.starts[0]!.payload,
    });
    expect(f.probes.get(f.starts[0]!.commandId)?.phase).toBe('cancelled');
  });

  it('cancels only the captured check when the foreground changes while polling', async () => {
    const f = fixture();
    const original = f.backend.invoke;
    f.backend.invoke = async (request) => {
      const result = await original(request);
      if (
        request.operation === 'team.launch.probe.start' &&
        result.ok &&
        result.value &&
        'phase' in result.value
      )
        return {
          ok: true,
          value: {
            ...result.value,
            phase: 'running',
            ok: false,
          } as BackendLaunchModelProbe,
        };
      return result;
    };
    expect(
      await prepareCapturedTeamModels({
        ...f.options,
        wait: async () => {
          f.revoke();
          f.options.handle.handleId = 'TEST-replacement';
        },
      })
    ).toMatchObject({ ready: false, message: 'Team context changed.' });
    const cancel = f.calls.find((call) => call.operation === 'team.launch.probe.cancel');
    expect(cancel).toMatchObject({
      handle: { handleId: 'TEST-original' },
      commandId: f.starts[0]!.commandId,
    });
    expect(f.starts).toHaveLength(1);
  });

  it('captures desired options before an asynchronous settings read', async () => {
    const f = fixture();
    const original = f.backend.invoke;
    f.backend.invoke = async (request) => {
      if (request.operation === 'team.launch.model.configuration.read')
        f.options.request.modelChecks[0]!.model = 'TEST-late-choice';
      return original(request);
    };
    expect((await prepareCapturedTeamModels(f.options)).ready).toBe(true);
    expect(f.starts[0]!.payload).toMatchObject({ model: 'edited-model' });
  });

  it.each([
    'workspace',
    'provider',
    'ambiguous-models',
    'unrepresented-model',
    'capability',
    'scope',
  ] as const)('refuses %s before native dispatch', async (kind) => {
    const f = fixture();
    if (kind === 'workspace') f.options.request.cwd = '/TEST/other';
    if (kind === 'provider') f.view.members[0]!.selected!.provider = 'codex';
    if (kind === 'capability') f.view.members[0]!.selected!.capabilities = ['model'];
    if (kind === 'scope') f.revoke();
    if (kind === 'ambiguous-models' || kind === 'unrepresented-model') {
      f.options.request.modelChecks.push({
        providerId: 'anthropic',
        model: 'saved-model',
        effort: 'medium',
      });
      if (kind === 'ambiguous-models') f.view.members[0]!.selected!.model = 'TEST-unmatched';
    }
    expect((await prepareCapturedTeamModels(f.options)).ready).toBe(false);
    expect(f.starts).toHaveLength(0);
  });

  it('does not publish success if the launch changes after the native checks', async () => {
    const f = fixture();
    const original = f.backend.invoke;
    let reads = 0;
    f.backend.invoke = async (request) => {
      if (request.operation === 'team.launch.model.configuration.read' && ++reads === 2)
        f.view.launch.rosterRevision = 'TEST-replacement';
      return original(request);
    };
    expect((await prepareCapturedTeamModels(f.options)).ready).toBe(false);
    expect(f.starts).toHaveLength(1);
  });
});

describe('waiting on a running captured check', () => {
  /**
   * The original runs until `finish`. Full reads answer from the probe journal; the status answers
   * from `status`, so a test can make it disagree with the journal.
   */
  function running(status: (id: string, finished: boolean) => BackendOperationResult) {
    const f = fixture();
    const original = f.backend.invoke;
    const log: string[] = [];
    let finished = false;
    let outcome: BackendLaunchModelProbe | undefined;
    f.backend.invoke = async (request) => {
      if (request.operation === 'team.launch.probe.status') {
        log.push('status');
        return status(request.commandId, finished);
      }
      if (request.operation === 'team.launch.probe.read') log.push('read');
      const result = await original(request);
      if (request.operation !== 'team.launch.probe.start' || !result.ok) return result;
      outcome = f.probes.get(request.commandId)!;
      const value = { ...outcome, phase: 'running' as const, ok: false };
      f.probes.set(request.commandId, value);
      return { ok: true, value };
    };
    const finish = (phase: BackendLaunchModelProbe['phase'] = 'completed') => {
      log.push('finish');
      finished = true;
      f.probes.set(outcome!.commandId, { ...outcome!, phase, ok: phase === 'completed' });
    };
    return { f, log, finish };
  }
  const answer = (id: string, value: boolean): BackendOperationResult => ({
    ok: true,
    value: { commandId: id, running: value },
  });

  it('polls only the status while the original runs and reads the outcome right after it ends', async () => {
    const { f, log, finish } = running((id, finished) => answer(id, !finished));
    let waits = 0;
    const prepared = await prepareCapturedTeamModels({
      ...f.options,
      wait: async () => {
        log.push('wait');
        if (++waits === 4) finish();
      },
    });
    expect(prepared.ready).toBe(true);
    // Bound: an owner that ends during a wait is noticed by the next status and read at once.
    expect(log).toEqual([
      'read',
      ...['wait', 'status', 'wait', 'status', 'wait', 'status'],
      'wait',
      'finish',
      'status',
      'read',
    ]);
    expect(f.calls.filter((call) => call.operation === 'team.launch.probe.cancel')).toEqual([]);
  });

  it('never takes an outcome from the status: only the full read ends the wait', async () => {
    let statuses = 0;
    const { f, log, finish } = running((id) => {
      // A status that disagrees with the journal, fails or answers for another command only
      // returns to the full read.
      if (++statuses === 2) throw new Error('TEST status transport');
      if (statuses === 3) return answer('TEST-other-command', true);
      return answer(id, false);
    });
    let reads = 0;
    const original = f.backend.invoke;
    f.backend.invoke = async (request) => {
      if (request.operation === 'team.launch.probe.read' && ++reads === 4) finish('cancelled');
      return original(request);
    };
    expect(await prepareCapturedTeamModels(f.options)).toMatchObject({
      ready: false,
      message: expect.stringContaining('check for Lead did not finish (cancelled)'),
    });
    expect(log).toEqual(['read', 'status', 'read', 'status', 'read', 'status', 'finish', 'read']);
  });

  it('returns to the full read every few seconds even while the status says running', async () => {
    let statuses = 0;
    // The status says running for three cycles; a wait that never returned to the full read
    // would log one long run of statuses instead.
    const { f, log, finish } = running((id) =>
      answer(id, ++statuses <= 3 * STATUS_POLLS_PER_FULL_READ)
    );
    let reads = 0;
    const original = f.backend.invoke;
    f.backend.invoke = async (request) => {
      if (request.operation === 'team.launch.probe.read' && ++reads === 3) finish();
      return original(request);
    };
    expect((await prepareCapturedTeamModels(f.options)).ready).toBe(true);
    const cycle = Array<string>(STATUS_POLLS_PER_FULL_READ - 1).fill('status');
    // The selection and configuration checks run again in the second full read mid-check.
    expect(log).toEqual(['read', ...cycle, 'read', ...cycle, 'finish', 'read']);
  });

  it('keeps the original deadline while the status still says running', async () => {
    let clock = 1_000_000;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      let deadline = Infinity;
      let late = 0;
      const { f, log } = running((id) => {
        // A status past the deadline would extend the wait; answer "ended" after a few to stop.
        if (clock >= deadline && ++late > 3) return answer(id, false);
        return answer(id, true);
      });
      const original = f.backend.invoke;
      f.backend.invoke = async (request) => {
        const result = await original(request);
        if (request.operation === 'team.launch.probe.start')
          deadline = clock + LAUNCH_CAPTURE_BUDGET_MS;
        if (request.operation === 'team.launch.probe.read') log.push(`at ${clock - deadline}`);
        return result;
      };
      const prepared = await prepareCapturedTeamModels({
        ...f.options,
        wait: async () => {
          clock += 30_000;
        },
      });
      expect(prepared).toMatchObject({
        ready: false,
        message: expect.stringContaining('check for Lead did not finish (timed-out)'),
      });
      expect(late).toBe(0);
      // The timeout is still decided by a full read that found the original running.
      expect(log.at(-2)).toBe('read');
      expect(Number(log.at(-1)!.slice(3))).toBeGreaterThanOrEqual(0);
      expect(log.filter((entry) => entry === 'read')).toHaveLength(2);
      expect(f.calls.at(-1)).toMatchObject({
        operation: 'team.launch.probe.cancel',
        commandId: f.starts[0]!.commandId,
      });
    } finally {
      now.mockRestore();
    }
  });
});

describe('exact member model choices', () => {
  function team() {
    const f = fixture();
    f.view.members[0]!.label = 'Arbitrary lead name';
    f.view.members.push({
      memberId: 'TEST-bob',
      label: 'Bob',
      role: 'member',
      selected: {
        ...f.view.members[0]!.selected!,
        workspace: '/TEST/bob-private-workspace',
        model: 'saved-bob',
        effort: 'low',
      },
    });
    const choices: TeamProvisioningModelCheckRequest[] = [
      {
        providerId: 'anthropic',
        model: 'edited-lead',
        effort: 'medium',
        targets: [{ kind: 'lead' }],
      },
      {
        providerId: 'anthropic',
        model: 'edited-bob',
        effort: 'high',
        targets: [{ kind: 'member', name: 'Bob' }],
      },
    ];
    const run = () =>
      prepareCapturedTeamModels({
        ...f.options,
        request: {
          ...f.options.request,
          modelChecks: choices,
          selectedModelChecks: choices,
        },
      });
    return { ...f, choices, run };
  }
  it('maps edited choices by authoritative role/name while retaining distinct captured workspaces', async () => {
    const f = team();
    expect((await f.run()).ready).toBe(true);
    expect(f.starts.map((request) => request.payload)).toEqual([
      expect.objectContaining({
        memberId: 'TEST-member',
        model: 'edited-lead',
        effort: 'medium',
      }),
      expect.objectContaining({
        memberId: 'TEST-bob',
        model: 'edited-bob',
        effort: 'high',
      }),
    ]);
    expect(JSON.stringify(f.starts)).not.toContain('/TEST/bob-private-workspace');
  });
  it('preserves a renamed member reference and never selects a different account by the new display name', async () => {
    const f = team();
    f.choices[1]!.targets = [{ kind: 'member', name: 'Renamed', originalName: 'Bob' }];
    expect((await f.run()).ready).toBe(true);
    expect(f.starts[1]!.payload).toMatchObject({
      memberId: 'TEST-bob',
      model: 'edited-bob',
    });
  });
  it.each(['duplicate', 'wrong-role', 'unconfigured', 'mixed'] as const)(
    'rejects %s mapping before any model request',
    async (reason) => {
      const f = team();
      if (reason === 'duplicate')
        f.choices[0]!.targets!.push({
          kind: 'member',
          name: 'Twin',
          originalName: 'Bob',
        });
      if (reason === 'wrong-role')
        f.choices[1]!.targets = [{ kind: 'member', name: 'Arbitrary lead name' }];
      if (reason === 'unconfigured') f.view.members[1]!.selected = null;
      if (reason === 'mixed') delete f.choices[1]!.targets;
      expect((await f.run()).ready).toBe(false);
      expect(f.starts).toHaveLength(0);
    }
  );
});

describe('serialized OpenCode checks', () => {
  it('prepares every selected route before the first check pins the shared config', async () => {
    const f = fixture();
    const lead = f.view.members[0];
    lead.selected = { ...lead.selected!, provider: 'opencode', model: 'gateway-lead/TEST-model' };
    f.view.members.push({
      memberId: 'TEST-bob',
      label: 'Bob',
      role: 'member',
      selected: { ...lead.selected, model: 'gateway-bob/TEST-model' },
    });
    const events: string[] = [];
    const invoke = f.backend.invoke;
    const prepareProbeSources = vi.fn((selections: readonly { memberId: string }[]) => {
      events.push(`sources:${selections.map((row) => row.memberId).join(',')}`);
      // A refused route is reported by its own check, which still runs.
      return Promise.reject(new Error('TEST route refused'));
    });
    const prepared = await prepareCapturedTeamModels({
      ...f.options,
      backend: {
        invoke: async (request) => {
          if (request.operation === 'team.launch.probe.start')
            events.push(`start:${request.payload.memberId}`);
          return invoke(request);
        },
        prepareProbeSources,
      },
      request: {
        cwd: '/TEST/workspace',
        providerId: 'opencode',
        providerIds: ['opencode'],
        modelChecks: [],
      },
    });
    expect(prepared.ready).toBe(true);
    expect(events).toEqual(['sources:TEST-member,TEST-bob', 'start:TEST-member', 'start:TEST-bob']);
  });
});

describe('explicit Team check renewal', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'TEST-team-check-renewal-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  /**
   * attempt reconstructs the caller against the same durable intent directory.
   * Each preparation ID retains its admitted original across later caller
   * reconstruction, without creating another outcome or custody owner.
   */
  function attempt(
    f: { options: Parameters<typeof prepareCapturedTeamModels>[0] },
    preparationId: string
  ) {
    return {
      ...f.options,
      intents: new FileTeamModelProbeIntents(directory),
      request: { ...f.options.request, preparationId },
    };
  }
  // A new explicit OpenCode preparation compares released evidence with the
  // existing Launch start budget. It renews insufficient evidence once and reuses
  // a sufficiently fresh proof, while old preparations retain their exact original.
  it.each([
    [1, 120_000, true],
    [1, 180_000, false],
    [4, 180_000, true],
  ] as const)(
    'renews short-lived completed OpenCode evidence only for a new explicit preparation (%s participants, %s ms)',
    async (participants, remainingMs, renewed) => {
      const f = fixture();
      f.view.members[0].selected!.provider = 'opencode';
      for (let index = 1; index < participants; index++) {
        f.view.members.push({
          ...structuredClone(f.view.members[0]),
          memberId: `TEST-member-${index}`,
          label: `Member-${index}`,
          role: 'member',
        });
      }
      const opencode = {
        options: {
          ...f.options,
          request: {
            ...f.options.request,
            providerId: 'opencode' as const,
            providerIds: ['opencode' as const],
            modelChecks: [],
          },
        },
      };
      expect((await prepareCapturedTeamModels(attempt(opencode, 'TEST-A'))).ready).toBe(true);
      const originals = new Set(f.starts.map((start) => start.commandId));
      for (const original of originals) {
        f.probes.get(original)!.expiresAt = Date.now() + remainingMs;
      }
      expect((await prepareCapturedTeamModels(attempt(opencode, 'TEST-A'))).ready).toBe(true);
      expect(f.starts).toHaveLength(participants);
      expect((await prepareCapturedTeamModels(attempt(opencode, 'TEST-B'))).ready).toBe(true);
      expect(f.starts).toHaveLength(participants * (renewed ? 2 : 1));
      if (renewed) {
        for (const start of f.starts.slice(participants)) {
          expect(originals.has(start.commandId)).toBe(false);
        }
      }
      expect((await prepareCapturedTeamModels(attempt(opencode, 'TEST-A'))).ready).toBe(true);
      expect(f.starts).toHaveLength(participants * (renewed ? 2 : 1));
    }
  );
  it('renews an expired completed proof once for a new preparation, preserving every old caller after cold reconstruction', async () => {
    const f = fixture();
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-A'))).ready).toBe(true);
    const first = f.starts[0]!.commandId;
    f.probes.get(first)!.expiresAt = Date.now() - 1;
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-A'))).ready).toBe(false);
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-B'))).ready).toBe(true);
    expect(f.starts).toHaveLength(2);
    expect(f.starts[1]!.commandId).not.toBe(first);
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-B'))).ready).toBe(true);
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-A'))).ready).toBe(false);
    expect(f.starts).toHaveLength(2);
  });
  it('holds a newly opened preparation on the original unknown ID even after that result becomes readable', async () => {
    const f = fixture();
    await prepareCapturedTeamModels(attempt(f, 'TEST-A'));
    f.probes.get(f.starts[0]!.commandId)!.expiresAt = Date.now() - 1;
    const original = f.backend.invoke;
    f.backend.invoke = async (request) =>
      request.operation === 'team.launch.probe.read'
        ? { ok: false, code: 'unavailable', outcome: 'unknown' }
        : original(request);
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-B'))).ready).toBe(false);
    f.backend.invoke = original;
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-B'))).ready).toBe(false);
    expect(f.starts).toHaveLength(1);
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-C'))).ready).toBe(true);
    expect(f.starts).toHaveLength(2);
  });
  it('never renews held custody and requires a new explicit preparation after clean cancellation', async () => {
    const f = fixture();
    await prepareCapturedTeamModels(attempt(f, 'TEST-A'));
    const saved = f.probes.get(f.starts[0]!.commandId)!;
    saved.phase = 'held';
    saved.ok = false;
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-B'))).ready).toBe(false);
    saved.phase = 'cancelled';
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-B'))).ready).toBe(false);
    expect(f.starts).toHaveLength(1);
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-C'))).ready).toBe(true);
    expect(f.starts).toHaveLength(2);
  });
  it('does not dispatch when original-intent association cannot be published', async () => {
    const f = fixture();
    const options = attempt(f, 'TEST-A');
    const intents = {
      read: options.intents.read.bind(options.intents),
      admit: async () => {
        throw new Error('TEST disk failure');
      },
    };
    expect((await prepareCapturedTeamModels({ ...options, intents })).ready).toBe(false);
    expect(f.starts).toHaveLength(0);
  });
  it('renews a held observation only after its original owner confirms clean cancellation', async () => {
    const f = fixture();
    await prepareCapturedTeamModels(attempt(f, 'TEST-A'));
    const id = f.starts[0]!.commandId;
    const saved = f.probes.get(id)!;
    saved.phase = 'held';
    saved.ok = false;
    const original = f.backend.invoke;
    f.backend.invoke = async (request) => {
      const result = await original(request);
      if (request.operation === 'team.launch.probe.cancel' && request.commandId === id) {
        saved.phase = 'cancelled';
        return { ok: true, value: saved };
      }
      return result;
    };
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-B'))).ready).toBe(true);
    expect(f.starts).toHaveLength(2);
    expect(f.starts[1]!.commandId).not.toBe(id);
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-A'))).ready).toBe(false);
    expect(f.starts).toHaveLength(2);
  });
  it('retires an invalidated proof only for a new preparation and obtains fresh admission rather than reusing cleanup success', async () => {
    const f = fixture();
    await prepareCapturedTeamModels(attempt(f, 'TEST-A'));
    const id = f.starts[0]!.commandId;
    const original = f.backend.invoke;
    f.backend.invoke = async (request) =>
      request.operation === 'team.launch.probe.read' && request.commandId === id
        ? { ok: false, code: 'conflict', outcome: 'rejected' }
        : original(request);
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-A'))).ready).toBe(false);
    expect(f.calls.filter((call) => call.operation === 'team.launch.probe.cancel')).toMatchObject([
      { commandId: id, handle: { handleId: 'TEST-original' } },
    ]);
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-B'))).ready).toBe(true);
    expect(f.starts).toHaveLength(2);
    expect(f.calls.find((call) => call.operation === 'team.launch.probe.cancel')?.commandId).toBe(
      id
    );
    expect(f.starts[1]!.commandId).not.toBe(id);
  });
  it('joins simultaneous new preparations to one successor using the Host original-ID replay contract', async () => {
    const f = fixture();
    await prepareCapturedTeamModels(attempt(f, 'TEST-A'));
    f.probes.get(f.starts[0]!.commandId)!.expiresAt = Date.now() - 1;
    const original = f.backend.invoke;
    f.backend.invoke = async (request) => {
      const prior = f.probes.get(request.commandId);
      return request.operation === 'team.launch.probe.start' && prior
        ? { ok: true, value: prior }
        : original(request);
    };
    const results = await Promise.all(
      ['TEST-B', 'TEST-C'].map((id) => prepareCapturedTeamModels(attempt(f, id)))
    );
    expect(results.every((result) => result.ready)).toBe(true);
    expect(f.starts).toHaveLength(2);
    expect((await prepareCapturedTeamModels(attempt(f, 'TEST-A'))).ready).toBe(false);
    expect(f.starts).toHaveLength(2);
  });
});

describe('existing dialog multi-provider preflight', () => {
  function mixed() {
    const f = fixture();
    for (const provider of ['codex', 'opencode'] as const)
      f.view.members.push({
        memberId: `TEST-${provider}`,
        label: provider,
        role: 'member',
        selected: {
          provider,
          workspace: `/TEST/${provider}`,
          model: `saved-${provider}`,
          capabilities: ['model'],
        },
      });
    const choices: TeamProvisioningModelCheckRequest[] = [
      {
        providerId: 'anthropic',
        model: 'edited-claude',
        effort: 'high',
        targets: [{ kind: 'lead' }],
      },
      {
        providerId: 'codex',
        model: 'edited-codex',
        targets: [{ kind: 'member', name: 'codex' }],
      },
      {
        providerId: 'opencode',
        model: 'TEST-local/edited-opencode',
        targets: [{ kind: 'member', name: 'opencode' }],
      },
    ];
    const options = {
      ...f.options,
      request: {
        ...f.options.request,
        providerIds: ['anthropic', 'codex', 'opencode'] as const,
        modelChecks: choices,
        selectedModelChecks: choices,
      },
    };
    // Keep the request's public mutable array shape.
    const run = () =>
      prepareCapturedTeamModels({
        ...options,
        request: {
          ...options.request,
          providerIds: [...options.request.providerIds],
        },
      });
    return { ...f, choices, run };
  }

  it('checks each exact member/account and applies the existing global context choice only to Claude', async () => {
    const f = mixed();
    expect((await f.run()).ready).toBe(true);
    expect(f.starts.map((call) => call.payload)).toEqual([
      expect.objectContaining({
        memberId: 'TEST-member',
        model: 'edited-claude',
        effort: 'high',
        context: 'model-default',
      }),
      {
        launchId: 'TEST-launch',
        rosterRevision: 'TEST-roster',
        memberId: 'TEST-codex',
        model: 'edited-codex',
      },
      {
        launchId: 'TEST-launch',
        rosterRevision: 'TEST-roster',
        memberId: 'TEST-opencode',
        model: 'TEST-local/edited-opencode',
      },
    ]);
    const originalIds = f.starts.map((call) => call.commandId);
    expect((await f.run()).ready).toBe(true);
    expect(f.starts.map((call) => call.commandId)).toEqual(originalIds);
  });

  it.each(['codex', 'opencode'] as const)(
    'supports a saved %s lead through the same dialog contract',
    async (provider) => {
      const f = fixture();
      f.view.members[0]!.selected = {
        provider,
        workspace: '/TEST/workspace',
        model: 'saved',
        capabilities: ['model'],
      };
      expect(
        (
          await prepareCapturedTeamModels({
            ...f.options,
            request: {
              cwd: '/TEST/workspace',
              providerId: provider,
              providerIds: [provider],
              limitContext: true,
              modelChecks: [
                {
                  providerId: provider,
                  model: 'edited',
                  targets: [{ kind: 'lead' }],
                },
              ],
            },
          })
        ).ready
      ).toBe(true);
      expect(f.starts[0]!.payload).toEqual({
        launchId: 'TEST-launch',
        rosterRevision: 'TEST-roster',
        memberId: 'TEST-member',
        model: 'edited',
      });
    }
  );

  it('retains an uncertain Codex check and stops before submitting OpenCode or a replacement', async () => {
    const f = mixed(),
      invoke = f.backend.invoke;
    f.backend.invoke = async (request) => {
      const result = await invoke(request);
      if (
        request.operation === 'team.launch.probe.start' &&
        'memberId' in request.payload &&
        request.payload.memberId === 'TEST-codex'
      )
        throw new Error('TEST-reply-lost');
      return result;
    };
    expect((await f.run()).ready).toBe(false);
    expect(f.starts).toHaveLength(2);
    const uncertain = f.starts[1]!;
    expect(
      f.calls.some(
        (call) =>
          call.operation === 'team.launch.probe.cancel' &&
          call.commandId === uncertain.commandId &&
          call.handle.handleId === 'TEST-original'
      )
    ).toBe(true);
    expect((await f.run()).ready).toBe(true);
    expect(f.starts.filter((call) => call.commandId === uncertain.commandId)).toHaveLength(1);
  });

  it('refuses a cross-provider member mapping before any native check', async () => {
    const f = mixed();
    f.choices[1]!.targets = [{ kind: 'member', name: 'opencode' }];
    expect((await f.run()).ready).toBe(false);
    expect(f.starts).toHaveLength(0);
  });
});

describe('existing Launch desired roster model preflight', () => {
  it.each(['targeted', 'untargeted', 'captured-default', 'member', 'saved-model', 'diagnostic'] as const)(
    'retains the exact original OpenCode destination for the later full roster CAS (%s)',
    async (mode) => {
      const f = fixture();
      const selected = {
        provider: 'opencode' as const, workspace: '/TEST/workspace', model: 'test-local/TEST-model',
        capabilities: ['model' as const],
      };
      const memberId = mode === 'member' ? 'TEST-opencode' : 'TEST-member';
      if (mode === 'member')
        f.view.members.push({ memberId, label: 'alice', role: 'member', selected });
      else f.view.members[0]!.selected = selected;
      if (mode === 'saved-model') f.view.launch.launchId = 'saved-model-' + 'a'.repeat(64);
      const before = structuredClone(f.view);
      const target = mode === 'member'
        ? { kind: 'member' as const, name: 'alice', originalName: 'alice' }
        : { kind: 'lead' as const };
      const directory = await mkdtemp(join(tmpdir(), 'TEST-opencode-product-roster-'));
      try {
        const choice: TeamProvisioningModelCheckRequest = {
          providerId: 'opencode', model: selected.model,
          ...(mode === 'untargeted' || mode === 'captured-default' ? {} : { targets: [target] }),
        };
        const options = { ...f.options, intents: new FileTeamModelProbeIntents(directory),
          request: { cwd: selected.workspace, providerId: 'opencode' as const,
            ...(mode === 'diagnostic' ? {} : { preparationId: 'TEST-original-preparation' }),
            modelChecks: mode === 'captured-default' ? [] : [choice] } };
        const result = await prepareCapturedTeamModels(options);
        const selection = {
          launchId: f.view.launch.launchId, rosterRevision: f.view.launch.rosterRevision,
          memberId, model: selected.model,
          ...(mode === 'diagnostic' ? {} :
            { draft: { providerId: 'opencode', target, workspace: selected.workspace } }),
        };
        expect(result.ready).toBe(true);
        if (mode === 'diagnostic') expect(result.capturedTeamReadiness).toBeUndefined();
        else expect(result.capturedTeamReadiness?.selections).toEqual([selection]);
        expect(f.starts.map(call => call.payload)).toEqual([selection]);
        const originalId = f.starts[0]!.commandId;
        const replay = await prepareCapturedTeamModels({
          ...options, intents: new FileTeamModelProbeIntents(directory),
        });
        expect(replay.ready).toBe(true);
        if (mode !== 'diagnostic') expect(replay.capturedTeamReadiness?.selections).toEqual([selection]);
        expect(f.starts.map(call => call.commandId)).toEqual([originalId]);
        expect(f.view).toEqual(before);
        expect(f.calls.every(call => call.operation === 'team.launch.model.configuration.read' ||
          call.operation.startsWith('team.launch.probe.'))).toBe(true);
      } finally { await rm(directory, { recursive: true, force: true }); }
    }
  );

  it.each(['anthropic', 'codex'] as const)('keeps unchanged %s readiness on its existing selection', async providerId => {
    const f = fixture();
    f.view.members[0].selected = { provider: providerId === 'anthropic' ? 'claude' : 'codex',
      workspace: '/TEST/workspace', model: 'TEST-model', capabilities: ['model'] };
    const directory = await mkdtemp(join(tmpdir(), 'TEST-unchanged-product-roster-'));
    try {
      const result = await prepareCapturedTeamModels({ ...f.options, intents: new FileTeamModelProbeIntents(directory),
        request: { cwd: '/TEST/workspace', providerId, preparationId: 'TEST-original-preparation',
          modelChecks: [{ providerId, model: 'TEST-model', targets: [{ kind: 'lead' }] }] } });
      expect(result.ready).toBe(true);
      expect(f.starts.map(call => call.payload)).toEqual([{ launchId: 'TEST-launch', rosterRevision: 'TEST-roster',
        memberId: 'TEST-member', model: 'TEST-model' }]);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('delegates provider changes, new members and explicit workspaces to the original Host without mutating its roster', async () => {
    const f = fixture();
    const choices: TeamProvisioningModelCheckRequest[] = [
      { providerId: 'codex', model: '__provider_default__', targets: [{ kind: 'lead' }] },
      {
        providerId: 'opencode',
        model: 'TEST-local/TEST-new',
        targets: [{ kind: 'member', name: 'new-worker' }],
      },
    ];
    const result = await prepareCapturedTeamModels({
      ...f.options,
      request: {
        cwd: '/TEST/edited-workspace',
        providerId: 'codex',
        providerIds: ['codex', 'opencode'],
        modelChecks: choices,
        selectedModelChecks: choices,
        limitContext: true,
      },
    });
    expect(result.ready).toBe(true);
    expect(f.starts.map((call) => call.payload)).toEqual([
      {
        launchId: 'TEST-launch',
        rosterRevision: 'TEST-roster',
        memberId: 'TEST-member',
        model: '__provider_default__',
        draft: {
          providerId: 'codex',
          target: { kind: 'lead' },
          workspace: '/TEST/edited-workspace',
        },
      },
      {
        launchId: 'TEST-launch',
        rosterRevision: 'TEST-roster',
        memberId: 'draft:new-worker',
        model: 'TEST-local/TEST-new',
        draft: {
          providerId: 'opencode',
          target: { kind: 'member', name: 'new-worker' },
          workspace: '/TEST/edited-workspace',
        },
      },
    ]);
    expect(
      f.calls.every(
        (call) =>
          call.operation.startsWith('team.launch.probe.') ||
          call.operation === 'team.launch.model.configuration.read'
      )
    ).toBe(true);
    expect(f.view.members).toHaveLength(1);
  });

  it('checks only retained desired members when the existing roster editor removes a member', async () => {
    const f = fixture();
    f.view.members.push({
      memberId: 'TEST-removed',
      label: 'removed',
      role: 'member',
      selected: { ...f.view.members[0]!.selected! },
    });
    expect(
      (
        await prepareCapturedTeamModels({
          ...f.options,
          request: {
            ...f.options.request,
            modelChecks: [
              { providerId: 'anthropic', model: 'edited-model', targets: [{ kind: 'lead' }] },
            ],
          },
        })
      ).ready
    ).toBe(true);
    expect(f.starts).toHaveLength(1);
    expect(f.starts[0]!.payload).toMatchObject({ memberId: 'TEST-member' });
  });
});

it('uses canonical workspace inheritance when the existing Launch form changes the Team workspace', async () => {
  const f = fixture();
  f.view.members.push(
    {
      memberId: 'TEST-inherited',
      label: 'inherited',
      role: 'member',
      selected: { ...f.view.members[0]!.selected!, workspaceInherited: true },
    },
    {
      memberId: 'TEST-explicit',
      label: 'explicit',
      role: 'member',
      selected: {
        ...f.view.members[0]!.selected!,
        workspace: '/TEST/private-member-project',
        workspaceInherited: false,
      },
    }
  );
  const choices: TeamProvisioningModelCheckRequest[] = [
    {
      providerId: 'anthropic',
      model: 'edited-model',
      effort: 'medium',
      targets: [
        { kind: 'lead' },
        { kind: 'member', name: 'inherited' },
        { kind: 'member', name: 'explicit' },
      ],
    },
  ];
  const run = () =>
    prepareCapturedTeamModels({
      ...f.options,
      request: { ...f.options.request, cwd: '/TEST/new-team-project', modelChecks: choices },
    });
  expect((await run()).ready).toBe(true);
  expect(
    f.starts.map((call) => ('draft' in call.payload ? call.payload.draft?.workspace : undefined))
  ).toEqual(['/TEST/new-team-project', '/TEST/new-team-project', undefined]);
  delete f.view.members[1]!.selected!.workspaceInherited;
  expect((await run()).ready).toBe(false);
  expect(f.starts).toHaveLength(3);
});

it.each(['none', 'minimal', 'ultra'] as const)(
  'existing saved Codex dialog model check preserves its native %s effort',
  async (effort) => {
    const f = fixture();
    f.view.members[0]!.selected = {
      provider: 'codex',
      workspace: '/TEST/workspace',
      model: 'saved',
      capabilities: ['model', 'effort'],
    };
    expect(
      (
        await prepareCapturedTeamModels({
          ...f.options,
          request: {
            cwd: '/TEST/workspace',
            providerId: 'codex',
            providerIds: ['codex'],
            modelChecks: [
              { providerId: 'codex', model: 'edited', effort, targets: [{ kind: 'lead' }] },
            ],
          },
        })
      ).ready
    ).toBe(true);
    expect(f.starts[0]!.payload).toMatchObject({
      memberId: 'TEST-member',
      model: 'edited',
      effort,
    });
  }
);

it('no model choices retain captured effort while an existing dialog row with omitted effort requests private Default', async () => {
  const retained = fixture();
  expect(
    (
      await prepareCapturedTeamModels({
        ...retained.options,
        request: { cwd: '/TEST/workspace', providerId: 'anthropic', modelChecks: [] },
      })
    ).ready
  ).toBe(true);
  expect(retained.starts[0]!.payload).toMatchObject({ model: 'saved-model', effort: 'medium' });
  expect('draft' in retained.starts[0]!.payload).toBe(false);
  const cleared = fixture();
  expect(
    (
      await prepareCapturedTeamModels({
        ...cleared.options,
        request: {
          cwd: '/TEST/workspace',
          providerId: 'anthropic',
          modelChecks: [
            { providerId: 'anthropic', model: '__provider_default__', targets: [{ kind: 'lead' }] },
          ],
        },
      })
    ).ready
  ).toBe(true);
  expect(cleared.starts[0]!.payload).toEqual({
    launchId: 'TEST-launch',
    rosterRevision: 'TEST-roster',
    memberId: 'TEST-member',
    model: '__provider_default__',
    draft: { providerId: 'anthropic', target: { kind: 'lead' }, workspace: '/TEST/workspace' },
  });
});

it.each(['codex', 'opencode'] as const)(
  'existing per-provider %s plan proves its member-only model destination without requiring the lead in that plan',
  async (provider) => {
    const f = fixture();
    f.view.members.push({
      memberId: 'TEST-provider-worker',
      label: 'worker',
      role: 'member',
      selected: {
        provider,
        workspace: '/TEST/workspace',
        workspaceInherited: true,
        model: 'saved',
        capabilities: ['model', 'effort'],
      },
    });
    const choices: TeamProvisioningModelCheckRequest[] = [
      {
        providerId: provider,
        model: 'edited',
        effort: 'high',
        targets: [{ kind: 'member', name: 'worker' }],
      },
    ];
    expect(
      (
        await prepareCapturedTeamModels({
          ...f.options,
          request: {
            cwd: '/TEST/workspace',
            providerId: provider,
            providerIds: [provider],
            modelChecks: choices,
            selectedModelChecks: choices,
          },
        })
      ).ready
    ).toBe(true);
    expect(f.starts).toHaveLength(1);
    expect(f.starts[0]!.payload).toMatchObject({
      memberId: 'TEST-provider-worker',
      model: 'edited',
      effort: 'high',
    });
  }
);

it('actual existing provider diagnostics/context/IPC normalization reaches each original member-only model intent and returns its scoped proof', async () => {
  const f = fixture();
  for (const provider of ['codex', 'opencode'] as const)
    f.view.members.push({
      memberId: `TEST-${provider}`,
      label: provider,
      role: 'member',
      selected: {
        provider,
        workspace: '/TEST/workspace',
        workspaceInherited: true,
        model: 'saved',
        capabilities: ['model', 'effort'],
      },
    });
  const directory = await mkdtemp(join(tmpdir(), 'TEST-existing-provider-dialog-'));
  try {
    const legacy = vi.fn();
    const handler = createPrepareProvisioningHandler(
      legacy,
      () => true,
      (_event, context, cwd, options) =>
        prepareCapturedTeamModels({
          ...f.options,
          intents: new FileTeamModelProbeIntents(directory),
          request: {
            ...options,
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
    for (const providerId of ['anthropic', 'codex', 'opencode'] as const) {
      const choices: TeamProvisioningModelCheckRequest[] = [
        {
          providerId,
          model: `TEST-${providerId}-edited`,
          effort: 'high',
          targets: [
            providerId === 'anthropic' ? { kind: 'lead' } : { kind: 'member', name: providerId },
          ],
        },
      ];
      const bound = bindTeamProvisioningContext(prepare, {
        kind: 'team',
        teamName: 'host-team:TEST-original',
        selectedModelChecks: choices,
        preparationId: 'TEST-ui-preparation',
      });
      const result = await runProviderPrepareDiagnostics({
        cwd: '/TEST/workspace',
        providerId,
        selectedModelIds: choices.map((row) => row.model),
        selectedModelChecks: choices,
        limitContext: true,
        prepareProvisioning: bound,
      });
      expect(result.status).toBe('ready');
      expect(result.capturedTeamReadiness).toMatchObject({
        handleId: 'TEST-original',
        preparationId: 'TEST-ui-preparation',
        selectionSignature: capturedTeamSelectionSignature({
          cwd: '/TEST/workspace',
          limitContext: true,
          selectedModelChecks: choices,
        }),
      });
    }
    expect(f.starts).toHaveLength(3);
    expect(f.starts.map((row) => row.payload)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ memberId: 'TEST-member' }),
        expect.objectContaining({ memberId: 'TEST-codex' }),
        expect.objectContaining({ memberId: 'TEST-opencode' }),
      ])
    );
    expect(legacy).not.toHaveBeenCalled();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

describe('existing dialog OpenCode verification passes', () => {
  function openCodeTeam(source = 'TEST-provider') {
    const f = fixture();
    for (const name of ['first', 'second'])
      f.view.members.push({
        memberId: `TEST-${name}`,
        label: name,
        role: 'member',
        selected: {
          provider: 'opencode',
          workspace: '/TEST/workspace',
          workspaceInherited: true,
          model: 'saved',
          capabilities: ['model', 'effort'],
        },
      });
    const choices: TeamProvisioningModelCheckRequest[] = ['first', 'second'].map((name) => ({
      providerId: 'opencode' as const,
      model: `${source}/${name}-model`,
      effort: 'high' as const,
      targets: [{ kind: 'member' as const, name }],
    }));
    return { ...f, choices };
  }

  async function runDialog(options: {
    preparationId?: string;
    cachedSecond?: boolean;
    source?: string;
  }) {
    const f = openCodeTeam(options.source);
    const directory = await mkdtemp(join(tmpdir(), 'TEST-opencode-dialog-passes-'));
    const modes: unknown[] = [];
    try {
      const handler = createPrepareProvisioningHandler(
        vi.fn(),
        () => true,
        (_event, context, cwd, request) =>
          prepareCapturedTeamModels({
            ...f.options,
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
        modes.push(args[5]);
        const result = await handler({} as IpcMainInvokeEvent, ...args);
        if (!result.success || !result.data) throw new Error(result.error);
        return result.data;
      };
      const result = await runProviderPrepareDiagnostics({
        cwd: '/TEST/workspace',
        providerId: 'opencode',
        selectedModelIds: f.choices.map((row) => row.model),
        selectedModelChecks: f.choices,
        prepareProvisioning: bindTeamProvisioningContext(prepare, {
          kind: 'team',
          teamName: 'host-team:TEST-original',
          selectedModelChecks: f.choices,
          ...(options.preparationId ? { preparationId: options.preparationId } : {}),
        }),
        ...(options.cachedSecond
          ? {
              cachedModelResultsById: {
                [f.choices[1].model]: {
                  status: 'ready' as const,
                  line: 'TEST cached line',
                  warningLine: null,
                },
              },
            }
          : {}),
      });
      return { ...f, modes, result };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  it.each([false, true])(
    'finishes with one Host preparation once its Launch proof is complete (cached model: %s)',
    async (cachedSecond) => {
      const { modes, result, starts, choices } = await runDialog({
        preparationId: 'TEST-ui-preparation',
        cachedSecond,
      });
      expect(modes).toEqual(['compatibility']);
      expect(result.status).toBe('ready');
      expect(result.capturedTeamReadiness).toMatchObject({
        preparationId: 'TEST-ui-preparation',
        selections: [
          expect.objectContaining({ memberId: 'TEST-first' }),
          expect.objectContaining({ memberId: 'TEST-second' }),
        ],
      });
      expect(result.modelResultsById[choices[0].model]).toMatchObject({
        status: 'ready',
        line: expect.stringMatching(/ - verified$/),
      });
      expect(starts).toHaveLength(2);
      // No raw Host model line reaches the dialog details.
      expect(result.details.filter((line) => /^Selected model/i.test(line))).toEqual([]);
    }
  );

  it('keeps the Host Launch proof for local OpenCode models while noting untested team tools', async () => {
    const { modes, result, choices } = await runDialog({
      preparationId: 'TEST-ui-preparation',
      source: 'lmstudio',
    });
    expect(modes).toEqual(['compatibility']);
    expect(result.modelResultsById[choices[0].model]).toMatchObject({
      status: 'notes',
      line: expect.stringMatching(/team tools not tested$/),
    });
    expect(result.status).toBe('notes');
    expect(result.capturedTeamReadiness?.preparationId).toBe('TEST-ui-preparation');
  });

  it('keeps the second pass when the Host result carries no Launch proof', async () => {
    const { modes, result, starts } = await runDialog({});
    expect(modes).toEqual(['compatibility', 'deep']);
    expect(result.capturedTeamReadiness).toBeUndefined();
    expect(starts).toHaveLength(2);
  });

  it.each(['failed', 'expired', 'expired-at-final-read'] as const)(
    'never reports a %s model check as verified for launch',
    async (outcome) => {
      const f = openCodeTeam();
      const directory = await mkdtemp(join(tmpdir(), 'TEST-opencode-unverified-'));
      const original = f.backend.invoke;
      let configurationReads = 0;
      f.backend.invoke = async (request) => {
        const result = await original(request);
        if (outcome === 'failed' && request.operation === 'team.launch.probe.start')
          f.probes.set(request.commandId, { ...f.probes.get(request.commandId)!, ok: false });
        if (
          outcome === 'expired-at-final-read' &&
          request.operation === 'team.launch.model.configuration.read' &&
          ++configurationReads === 2
        )
          // The completed proofs are the same Host records the preparation already holds.
          for (const probe of f.probes.values()) probe.expiresAt = Date.now() - 1;
        return request.operation === 'team.launch.probe.start'
          ? { ok: true, value: f.probes.get(request.commandId)! }
          : result;
      };
      const prepare = () =>
        prepareCapturedTeamModels({
          ...f.options,
          intents: new FileTeamModelProbeIntents(directory),
          request: {
            cwd: '/TEST/workspace',
            providerId: 'opencode',
            providerIds: ['opencode'],
            modelChecks: f.choices,
            selectedModelChecks: f.choices,
            preparationId: 'TEST-preparation',
          },
        });
      try {
        if (outcome === 'expired') {
          // A later call for the same preparation rereads the original, now expired, proof.
          expect((await prepare()).ready).toBe(true);
          for (const probe of f.probes.values()) probe.expiresAt = Date.now() - 1;
        }
        const result = await prepare();
        expect(result.ready).toBe(false);
        expect(result.capturedTeamReadiness).toBeUndefined();
        expect([...(result.details ?? []), result.message].join('\n')).not.toMatch(
          /verified for launch/i
        );
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  );
});
