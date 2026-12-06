// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { withTeamCreationOperations } from '../../../src/features/agent-backend/main/application/HostTeamOperations';

import type {
  HostTeamOperation,
  HostTeamOperationIntegration,
} from '../../../src/features/agent-backend/main';
import type { CapturedTeamCreationPort } from '../../../src/features/agent-backend/main/application/createdHostTeam';
import type { CreateTeamLaunchPreparationInput } from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';

function fixture() {
  const owner = { contextId: 'TEST-context', ownerResourceRef: 'TEST-owner' };
  const input: CreateTeamLaunchPreparationInput = {
    preparationId: 'TEST-preparation',
    draft: {
      contextId: owner.contextId,
      teamName: 'TEST-team',
      savedSettings: {
        cwd: '/TEST/workspace',
        providerId: 'opencode',
        model: 'gateway-lead-0123456789ab/TEST-model',
      },
      members: [
        {
          name: 'alice',
          memberSettings: {
            providerId: 'opencode',
            model: 'gateway-alice-0123456789ab/TEST-model',
          },
        },
      ],
    },
  };
  const target: CapturedTeamCreationPort = {
    prepare: vi.fn(async (_action, captured) => ({
      preparationId: captured.preparationId,
      draftDigest: 'a'.repeat(64),
      ready: false,
      probes: [],
    })),
    submit: vi.fn(async () => {
      throw new Error('TEST submit not expected');
    }),
  };
  return { owner, input, target };
}

describe('Host app-shell operation boundary', () => {
  it('prepares existing artifacts before capture and preserves the original input through an await', async () => {
    const f = fixture();
    const original = structuredClone(f.input);
    let release!: () => void;
    const preparation = new Promise<void>((resolve) => {
      release = resolve;
    });
    const order: string[] = [];
    const integrate: HostTeamOperationIntegration = async (operation, dispatch) => {
      order.push('source hold');
      expect(operation.payload).toEqual(original);
      await preparation;
      order.push('artifact ready');
      const result = await dispatch();
      order.push('observe original result');
      return result;
    };
    const port = withTeamCreationOperations(
      () => f.target,
      f.owner,
      () => integrate
    );
    const pending = port.prepare('prepare', f.input);
    f.input.draft.savedSettings.model = 'unrelated/provider-model';
    expect(f.target.prepare).not.toHaveBeenCalled();
    release();
    await pending;
    expect(f.target.prepare).toHaveBeenCalledExactlyOnceWith('prepare', original, undefined);
    expect(order).toEqual(['source hold', 'artifact ready', 'observe original result']);
  });

  it('does not enter Host capture when the existing binding owner refuses preparation', async () => {
    const f = fixture();
    const integrate: HostTeamOperationIntegration = async () => {
      throw new Error('TEST binding expired');
    };
    const port = withTeamCreationOperations(
      () => f.target,
      f.owner,
      () => integrate
    );
    await expect(port.prepare('prepare', f.input)).rejects.toThrow('TEST binding expired');
    expect(f.target.prepare).not.toHaveBeenCalled();
    expect(f.target.submit).not.toHaveBeenCalled();
  });

  it('keeps read and cancel on the captured preparation instead of generating another command', async () => {
    const f = fixture();
    const seen: HostTeamOperation[] = [];
    const integrate: HostTeamOperationIntegration = async (operation, dispatch) => {
      seen.push(operation);
      return dispatch();
    };
    const port = withTeamCreationOperations(
      () => f.target,
      f.owner,
      () => integrate
    );
    await port.prepare('probe.read', f.input);
    await port.prepare('probe.cancel', f.input);
    expect(seen.map((row) => [row.method, row.commandId, row.ownerResourceRef])).toEqual([
      ['team.creation.probe.read', f.input.preparationId, f.owner.ownerResourceRef],
      ['team.creation.probe.cancel', f.input.preparationId, f.owner.ownerResourceRef],
    ]);
    expect(f.target.submit).not.toHaveBeenCalled();
  });
});
