import { OPENCODE_WINDOWS_ACCESS_DENIED_MESSAGE } from '@shared/utils/openCodeWindowsAccessDenied';
import { describe, expect, it, vi } from 'vitest';

import { runProviderPrepareDiagnostics } from './providerPrepareDiagnostics';

import type { TeamProvisioningPrepareResult } from '@shared/types';

function runOneModelPrepareDiagnostics(modelId: string, prepared: TeamProvisioningPrepareResult) {
  const prepareProvisioning = vi.fn(async () => prepared);
  return runProviderPrepareDiagnostics({
    cwd: '/workspace/test-project',
    providerId: 'opencode',
    selectedModelIds: [modelId],
    prepareProvisioning,
  }).then((result) => ({ result, prepareProvisioning }));
}

describe('runProviderPrepareDiagnostics', () => {
  it.each(['compatible', 'deferred'] as const)(
    'requires OpenCode %s status to pass deep verification',
    async (status) => {
      const modelId =
        status === 'deferred' ? 'kimi-code-plan-global/kimi-for-coding' : 'local-lab/team-model';
      type PrepareProvisioning = Parameters<
        typeof runProviderPrepareDiagnostics
      >[0]['prepareProvisioning'];
      const prepareProvisioning = vi.fn<PrepareProvisioning>(
        async (
          _cwd,
          _providerId,
          _providerIds,
          modelIds,
          _limitContext,
          verificationMode
        ): Promise<TeamProvisioningPrepareResult> => ({
          ready: true,
          message: '',
          details: [
            verificationMode === 'compatibility'
              ? status === 'deferred'
                ? `Selected model ${modelId} requires strict deep verification.`
                : `Selected model ${modelId} is compatible. Deep verification pending.`
              : `Selected model ${modelId} verified for launch with Agent Teams tool coordination.`,
          ],
        })
      );

      const result = await runProviderPrepareDiagnostics({
        cwd: '/workspace/test-project',
        providerId: 'opencode',
        selectedModelIds: [modelId],
        prepareProvisioning,
      });

      expect(prepareProvisioning).toHaveBeenCalledTimes(2);
      expect(prepareProvisioning.mock.calls.map((call) => call[5])).toEqual([
        'compatibility',
        'deep',
      ]);
      expect(prepareProvisioning.mock.calls[1]?.[3]).toEqual([modelId]);
      expect(result.status).toBe('ready');
      expect(result.modelResultsById[modelId]?.status).toBe('ready');
    }
  );

  it('never treats deferred passive status as launch proof when deep verification fails', async () => {
    const modelId = 'kimi-code-plan-global/kimi-for-coding';
    const prepareProvisioning = vi.fn(
      async (_cwd, _providerId, _providers, _models, _limit, mode) => ({
        ready: mode === 'compatibility',
        message: '',
        details: [
          mode === 'compatibility'
            ? `Selected model ${modelId} requires strict deep verification.`
            : `Selected model ${modelId} is unavailable. Authentication is required.`,
        ],
      })
    );
    const result = await runProviderPrepareDiagnostics({
      cwd: '/workspace/TEST-project',
      providerId: 'opencode',
      selectedModelIds: [modelId],
      prepareProvisioning,
    });
    expect(prepareProvisioning.mock.calls.map((call) => call[5])).toEqual([
      'compatibility',
      'deep',
    ]);
    expect(result.status).toBe('failed');
  });

  it('preserves a macOS project access remedy instead of replacing it with Windows advice', async () => {
    const diagnostic =
      'Project folder access denied (EPERM). Grant Agent Teams access in system privacy settings.';
    const result = await runProviderPrepareDiagnostics({
      cwd: '/Users/TEST/Library/CloudStorage/test-project',
      providerId: 'opencode',
      selectedModelIds: [],
      prepareProvisioning: async (): Promise<TeamProvisioningPrepareResult> => ({
        ready: false,
        message: diagnostic,
      }),
    });

    expect(result.status).toBe('failed');
    expect(result.details).toEqual([diagnostic]);
  });

  it('normalizes OpenCode access-denied provider failures', async () => {
    const result = await runProviderPrepareDiagnostics({
      cwd: 'C:\\Program Files\\locked-project',
      providerId: 'opencode',
      selectedModelIds: [],
      prepareProvisioning: async (): Promise<TeamProvisioningPrepareResult> => ({
        ready: false,
        message: 'OpenCode bridge failed: EPERM: operation not permitted, mkdir C:\\Program Files',
      }),
    });

    expect(result.status).toBe('failed');
    expect(result.details).toEqual([OPENCODE_WINDOWS_ACCESS_DENIED_MESSAGE]);
  });

  it('keeps non-OpenCode access-denied provider failures generic', async () => {
    const detail = 'EACCES: permission denied, open C:\\work\\repo';
    const result = await runProviderPrepareDiagnostics({
      cwd: 'C:\\work\\repo',
      providerId: 'anthropic',
      selectedModelIds: [],
      prepareProvisioning: async (): Promise<TeamProvisioningPrepareResult> => ({
        ready: false,
        message: detail,
      }),
    });

    expect(result.status).toBe('failed');
    expect(result.details).toEqual([detail]);
  });

  it('normalizes OpenCode access-denied runtime note details', async () => {
    const result = await runProviderPrepareDiagnostics({
      cwd: 'C:\\Program Files\\locked-project',
      providerId: 'opencode',
      selectedModelIds: [],
      prepareProvisioning: async (): Promise<TeamProvisioningPrepareResult> => ({
        ready: true,
        message: '',
        warnings: ['EACCES: permission denied, open C:\\Program Files\\locked-project'],
      }),
    });

    expect(result.status).toBe('notes');
    expect(result.details).toEqual([OPENCODE_WINDOWS_ACCESS_DENIED_MESSAGE]);
    expect(result.warnings).toEqual([OPENCODE_WINDOWS_ACCESS_DENIED_MESSAGE]);
  });

  it('treats model-scoped OpenCode access-denied details as provider failures', async () => {
    const result = await runProviderPrepareDiagnostics({
      cwd: 'C:\\Program Files\\locked-project',
      providerId: 'opencode',
      selectedModelIds: ['opencode/big-pickle'],
      prepareProvisioning: async (): Promise<TeamProvisioningPrepareResult> => ({
        ready: false,
        message: 'Selected model opencode/big-pickle is unavailable.',
        details: [
          'Selected model opencode/big-pickle is unavailable. EPERM: operation not permitted',
        ],
      }),
    });

    expect(result.status).toBe('failed');
    expect(result.details).toEqual([OPENCODE_WINDOWS_ACCESS_DENIED_MESSAGE]);
    expect(result.modelResultsById).toEqual({});
  });

  it('surfaces an experimental override only for an explicitly overrideable model failure', async () => {
    const modelId = 'ollama/qwen3:4b';
    const result = await runProviderPrepareDiagnostics({
      cwd: '/workspace/test-project',
      providerId: 'opencode',
      selectedModelIds: [modelId],
      prepareProvisioning: async (
        _cwd,
        _providerId,
        _providerIds,
        _modelIds,
        _limitContext,
        verificationMode
      ): Promise<TeamProvisioningPrepareResult> =>
        verificationMode === 'compatibility'
          ? {
              ready: true,
              message: 'Compatible.',
              details: [`Selected model ${modelId} is compatible. Deep verification pending.`],
            }
          : {
              ready: false,
              message: `Selected model ${modelId} is unavailable.`,
              details: [
                `Selected model ${modelId} is unavailable. Agent Teams coordination was not confirmed.`,
              ],
              issues: [
                {
                  providerId: 'opencode',
                  modelId,
                  scope: 'model',
                  severity: 'blocking',
                  code: 'local_coordination_probe_failed',
                  message: 'Agent Teams coordination was not confirmed.',
                  experimentalOverrideAvailable: true,
                },
              ],
            },
    });

    expect(result.status).toBe('failed');
    expect(result.experimentalOverrideAvailable).toBe(true);
    expect(result.modelResultsById[modelId]).toMatchObject({
      status: 'failed',
      experimentalOverrideAvailable: true,
    });
  });

  describe('captured Launch proof', () => {
    const modelId = 'TEST-provider/remote-model';
    const capturedTeamReadiness = {
      handleId: 'TEST-handle',
      preparationId: 'TEST-preparation',
      launchId: 'TEST-launch',
      rosterRevision: 'TEST-roster',
      selectionSignature: 'TEST-signature',
      expiresAt: Date.now() + 60_000,
    };
    const run = (prepared: TeamProvisioningPrepareResult) =>
      runOneModelPrepareDiagnostics(modelId, prepared);

    it('never turns a proof on a result that is not ready into a verified model', async () => {
      const { result } = await run({
        ready: false,
        message: 'The requested model is not available.',
        capturedTeamReadiness,
      });
      expect(result.modelResultsById[modelId]?.status).toBe('failed');
      expect(result.status).toBe('failed');
      expect(result.capturedTeamReadiness).toBeUndefined();
    });

    it('keeps a model warning visible next to a proof', async () => {
      const { result, prepareProvisioning } = await run({
        ready: true,
        message: '',
        details: [`Selected model ${modelId} could not be verified. TEST warning.`],
        capturedTeamReadiness,
      });
      expect(prepareProvisioning).toHaveBeenCalledTimes(1);
      expect(result.modelResultsById[modelId]).toMatchObject({
        status: 'notes',
        line: expect.stringContaining('check failed'),
      });
      expect(result.warnings).toEqual([result.modelResultsById[modelId]?.line]);
      expect(result.capturedTeamReadiness).toBeUndefined();
    });
  });

  describe('Host Create proof', () => {
    const modelId = 'TEST-provider/local-model';
    const createdTeamReadiness = {
      preparationId: 'TEST-preparation',
      selectionSignature: 'TEST-signature',
      draftDigest: 'a'.repeat(64),
      expiresAt: Date.now() + 60_000,
    };
    const run = (prepared: TeamProvisioningPrepareResult) =>
      runOneModelPrepareDiagnostics(modelId, prepared);

    it('ends with the one completed Host check instead of a second deep check', async () => {
      const { result, prepareProvisioning } = await run({
        ready: true,
        message: 'All selected providers are ready.',
        createdTeamReadiness,
      });
      expect(prepareProvisioning).toHaveBeenCalledTimes(1);
      expect(result.modelResultsById[modelId]?.status).toBe('ready');
      expect(result.status).toBe('ready');
      expect(result.createdTeamReadiness).toEqual(createdTeamReadiness);
    });

    it.each(['anthropic', 'codex'] as const)(
      'ends a %s row of a mixed form with the one Host check instead of a second deep check',
      async (providerId) => {
        const prepareProvisioning = vi.fn(async () => ({
          ready: true,
          message: 'All selected providers are ready.',
          createdTeamReadiness,
        }));
        const result = await runProviderPrepareDiagnostics({
          cwd: '/workspace/test-project',
          providerId,
          selectedModelIds: ['TEST-model'],
          prepareProvisioning,
        });
        expect(prepareProvisioning).toHaveBeenCalledTimes(1);
        expect(result.status).toBe('ready');
        expect(result.createdTeamReadiness).toEqual(createdTeamReadiness);
      }
    );

    it('keeps a model warning visible next to a Create proof and drops the proof', async () => {
      const { result, prepareProvisioning } = await run({
        ready: true,
        message: '',
        details: [`Selected model ${modelId} could not be verified. TEST warning.`],
        createdTeamReadiness,
      });
      expect(prepareProvisioning).toHaveBeenCalledTimes(1);
      expect(result.modelResultsById[modelId]?.status).toBe('notes');
      expect(result.createdTeamReadiness).toBeUndefined();
    });
  });
});
